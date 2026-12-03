-- 0009_financial_precision_cap.sql
-- Shared Expense MVP (Phase 6B Stage 2): Financial Precision Cap
-- Aligns PostgreSQL table constraints and RPC safe integer bounds with JavaScript
-- Number.MAX_SAFE_INTEGER (9007199254740991) without modifying migrations 0001-0008.
--
-- ============================================================================
-- READ-ONLY EXISTING DATA INSPECTION QUERIES (Run manually before applying if desired):
--   SELECT id, space_id, total_amount FROM public.expenses WHERE total_amount <= 0 OR total_amount > 9007199254740991;
--   SELECT id, expense_id, share_amount FROM public.expense_shares WHERE share_amount < 0 OR share_amount > 9007199254740991;
--   SELECT id, space_id, amount FROM public.settlements WHERE amount <= 0 OR amount > 9007199254740991;
-- ============================================================================

-- 1. Existing Data Safety Verification (fails cleanly without altering historical data)
DO $$
DECLARE
  v_max_safe_js CONSTANT BIGINT := 9007199254740991;
  v_bad_expenses BIGINT;
  v_bad_shares BIGINT;
  v_bad_settlements BIGINT;
  v_bad_workspace_agg BIGINT;
BEGIN
  SELECT COUNT(*)
    INTO v_bad_expenses
    FROM public.expenses e
   WHERE e.total_amount <= 0
      OR e.total_amount > v_max_safe_js;

  IF v_bad_expenses > 0 THEN
    RAISE EXCEPTION 'Migration 0009 aborted: found % row(s) in public.expenses exceeding safe integer bounds (1..%)',
      v_bad_expenses, v_max_safe_js;
  END IF;

  SELECT COUNT(*)
    INTO v_bad_shares
    FROM public.expense_shares es
   WHERE es.share_amount < 0
      OR es.share_amount > v_max_safe_js;

  IF v_bad_shares > 0 THEN
    RAISE EXCEPTION 'Migration 0009 aborted: found % row(s) in public.expense_shares exceeding safe integer bounds (0..%)',
      v_bad_shares, v_max_safe_js;
  END IF;

  SELECT COUNT(*)
    INTO v_bad_settlements
    FROM public.settlements s
   WHERE s.amount <= 0
      OR s.amount > v_max_safe_js;

  IF v_bad_settlements > 0 THEN
    RAISE EXCEPTION 'Migration 0009 aborted: found % row(s) in public.settlements exceeding safe integer bounds (1..%)',
      v_bad_settlements, v_max_safe_js;
  END IF;

  WITH per_member AS (
    SELECT sm.space_id,
           sm.user_id,
           COALESCE((
             SELECT SUM(e.total_amount)::NUMERIC
               FROM public.expenses e
              WHERE e.space_id = sm.space_id
                AND e.deleted_at IS NULL
                AND e.paid_by_user_id = sm.user_id
           ), 0::NUMERIC) AS paid_num,
           COALESCE((
             SELECT SUM(es.share_amount)::NUMERIC
               FROM public.expense_shares es
               JOIN public.expenses e ON e.id = es.expense_id
              WHERE e.space_id = sm.space_id
                AND e.deleted_at IS NULL
                AND es.user_id = sm.user_id
           ), 0::NUMERIC) AS share_num,
           COALESCE((
             SELECT SUM(s.amount)::NUMERIC
               FROM public.settlements s
              WHERE s.space_id = sm.space_id
                AND s.status = 'active'
                AND s.from_user_id = sm.user_id
           ), 0::NUMERIC) AS sent_num,
           COALESCE((
             SELECT SUM(s.amount)::NUMERIC
               FROM public.settlements s
              WHERE s.space_id = sm.space_id
                AND s.status = 'active'
                AND s.to_user_id = sm.user_id
           ), 0::NUMERIC) AS recv_num
      FROM public.space_members sm
  )
  SELECT COUNT(*)
    INTO v_bad_workspace_agg
    FROM per_member pm
   WHERE pm.paid_num > v_max_safe_js::NUMERIC
      OR pm.share_num > v_max_safe_js::NUMERIC
      OR pm.sent_num > v_max_safe_js::NUMERIC
      OR pm.recv_num > v_max_safe_js::NUMERIC
      OR abs(pm.paid_num - pm.share_num + pm.sent_num - pm.recv_num) > v_max_safe_js::NUMERIC;

  IF v_bad_workspace_agg > 0 THEN
    RAISE EXCEPTION 'Migration 0009 aborted: found % workspace member aggregate(s) exceeding safe integer bounds (+-% )',
      v_bad_workspace_agg, v_max_safe_js;
  END IF;
END $$;

-- 2. Add idempotent table-level safe integer CHECK constraints (preserves 0001 constraints)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.expenses'::regclass
       AND conname = 'chk_expenses_total_amount_safe_js'
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT chk_expenses_total_amount_safe_js
      CHECK (total_amount <= 9007199254740991);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.expense_shares'::regclass
       AND conname = 'chk_expense_shares_amount_safe_js'
  ) THEN
    ALTER TABLE public.expense_shares
      ADD CONSTRAINT chk_expense_shares_amount_safe_js
      CHECK (share_amount <= 9007199254740991);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.settlements'::regclass
       AND conname = 'chk_settlements_amount_safe_js'
  ) THEN
    ALTER TABLE public.settlements
      ADD CONSTRAINT chk_settlements_amount_safe_js
      CHECK (amount <= 9007199254740991);
  END IF;
END $$;

-- 3. Align create_expense RPC with JavaScript safe integer bounds (9007199254740991)
CREATE OR REPLACE FUNCTION public.create_expense(
  p_space_id UUID,
  p_title TEXT,
  p_total_amount BIGINT,
  p_expense_date DATE,
  p_category_id UUID,
  p_paid_by_user_id UUID,
  p_split_mode TEXT,
  p_note TEXT DEFAULT NULL,
  p_shares JSONB DEFAULT NULL
)
RETURNS public.expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_max_safe_js CONSTANT BIGINT := 9007199254740991;
  v_max_safe_js_num CONSTANT NUMERIC := 9007199254740991::NUMERIC;
  v_clean_title TEXT := btrim(COALESCE(p_title, ''));
  v_clean_note TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_member_ids UUID[];
  v_share_1 BIGINT;
  v_share_2 BIGINT;
  v_elem JSONB;
  v_elem_user_id UUID;
  v_elem_amount_text TEXT;
  v_elem_amount_num NUMERIC;
  v_elem_amount BIGINT;
  v_found_1 BOOLEAN := false;
  v_found_2 BOOLEAN := false;
  v_expense public.expenses%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  -- Parent-first workspace lock before membership and financial state checks
  PERFORM 1 FROM public.shared_spaces WHERE id = p_space_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  IF length(v_clean_title) = 0 OR length(v_clean_title) > 150 THEN
    RAISE EXCEPTION 'Expense description must be between 1 and 150 characters';
  END IF;

  IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
    RAISE EXCEPTION 'Total amount must be greater than zero';
  END IF;

  IF p_total_amount > v_max_safe_js THEN
    RAISE EXCEPTION 'Total amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
  END IF;

  IF p_expense_date IS NULL THEN
    RAISE EXCEPTION 'Expense date is required';
  END IF;

  IF p_category_id IS NULL THEN
    RAISE EXCEPTION 'Category ID is required';
  END IF;

  IF p_paid_by_user_id IS NULL THEN
    RAISE EXCEPTION 'Paid by user ID is required';
  END IF;

  IF p_split_mode IS NULL OR p_split_mode NOT IN ('equal', 'custom') THEN
    RAISE EXCEPTION 'Split mode is required and must be equal or custom';
  END IF;

  -- MVP: space_members holds active workspace members only (fixed membership)
  SELECT ARRAY(
    SELECT sm.user_id
      FROM public.space_members sm
     WHERE sm.space_id = p_space_id
     ORDER BY sm.joined_at ASC, sm.user_id ASC
  ) INTO v_member_ids;

  IF COALESCE(array_length(v_member_ids, 1), 0) <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members before recording expenses';
  END IF;

  IF NOT (p_paid_by_user_id = ANY(v_member_ids)) THEN
    RAISE EXCEPTION 'Payer must be an active member of this workspace';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.categories c
     WHERE c.id = p_category_id
       AND c.space_id = p_space_id
       AND c.is_active = true
  ) THEN
    RAISE EXCEPTION 'Category not found or inactive in this workspace';
  END IF;

  IF p_split_mode = 'equal' THEN
    -- Deterministic odd Rupiah split: first member gets floor, second gets remainder
    v_share_1 := p_total_amount / 2;
    v_share_2 := p_total_amount - v_share_1;
  ELSE
    IF p_shares IS NULL OR jsonb_typeof(p_shares) <> 'array' OR jsonb_array_length(p_shares) <> 2 THEN
      RAISE EXCEPTION 'Custom split requires exactly 2 share entries';
    END IF;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_shares)
    LOOP
      IF jsonb_typeof(v_elem) <> 'object' THEN
        RAISE EXCEPTION 'Each custom share entry must be a JSON object';
      END IF;

      v_elem_user_id := NULLIF(btrim(COALESCE(v_elem ->> 'user_id', '')), '')::UUID;
      IF v_elem_user_id IS NULL THEN
        RAISE EXCEPTION 'Each custom share entry must include user_id';
      END IF;

      v_elem_amount_text := btrim(COALESCE(v_elem ->> 'share_amount', ''));
      IF v_elem_amount_text !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'Custom share amounts must be non-negative whole Rupiah integers';
      END IF;

      IF length(v_elem_amount_text) > 16 THEN
        RAISE EXCEPTION 'Custom share amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
      END IF;

      v_elem_amount_num := v_elem_amount_text::NUMERIC;
      IF v_elem_amount_num > v_max_safe_js_num THEN
        RAISE EXCEPTION 'Custom share amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
      END IF;

      v_elem_amount := v_elem_amount_num::BIGINT;

      IF v_elem_user_id = v_member_ids[1] AND NOT v_found_1 THEN
        v_share_1 := v_elem_amount;
        v_found_1 := true;
      ELSIF v_elem_user_id = v_member_ids[2] AND NOT v_found_2 THEN
        v_share_2 := v_elem_amount;
        v_found_2 := true;
      ELSE
        RAISE EXCEPTION 'Custom shares must reference both active workspace members once each';
      END IF;
    END LOOP;

    IF NOT (v_found_1 AND v_found_2) THEN
      RAISE EXCEPTION 'Custom shares must include both active workspace members';
    END IF;

    IF (v_share_1::NUMERIC + v_share_2::NUMERIC) <> p_total_amount::NUMERIC THEN
      RAISE EXCEPTION 'Total shares (%) must equal total expense amount (%)', (v_share_1::NUMERIC + v_share_2::NUMERIC), p_total_amount;
    END IF;
  END IF;

  INSERT INTO public.expenses (
    space_id,
    title,
    total_amount,
    expense_date,
    category_id,
    paid_by_user_id,
    split_mode,
    note,
    created_by,
    updated_by
  )
  VALUES (
    p_space_id,
    v_clean_title,
    p_total_amount,
    p_expense_date,
    p_category_id,
    p_paid_by_user_id,
    p_split_mode,
    v_clean_note,
    v_user_id,
    v_user_id
  )
  RETURNING * INTO v_expense;

  -- Insert shares deterministically ordered by user_id ASC
  IF v_member_ids[1] < v_member_ids[2] THEN
    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES
      (v_expense.id, v_member_ids[1], v_share_1),
      (v_expense.id, v_member_ids[2], v_share_2);
  ELSE
    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES
      (v_expense.id, v_member_ids[2], v_share_2),
      (v_expense.id, v_member_ids[1], v_share_1);
  END IF;

  RETURN v_expense;
END;
$$;

REVOKE ALL ON FUNCTION public.create_expense(UUID, TEXT, BIGINT, DATE, UUID, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_expense(UUID, TEXT, BIGINT, DATE, UUID, UUID, TEXT, TEXT, JSONB) TO authenticated;

-- 4. Align update_expense RPC with JavaScript safe integer bounds (9007199254740991)
CREATE OR REPLACE FUNCTION public.update_expense(
  p_expense_id UUID,
  p_title TEXT,
  p_total_amount BIGINT,
  p_expense_date DATE,
  p_category_id UUID,
  p_paid_by_user_id UUID,
  p_split_mode TEXT,
  p_note TEXT DEFAULT NULL,
  p_shares JSONB DEFAULT NULL
)
RETURNS public.expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_max_safe_js CONSTANT BIGINT := 9007199254740991;
  v_max_safe_js_num CONSTANT NUMERIC := 9007199254740991::NUMERIC;
  v_clean_title TEXT := btrim(COALESCE(p_title, ''));
  v_clean_note TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_space_id UUID;
  v_existing public.expenses%ROWTYPE;
  v_member_ids UUID[];
  v_share_1 BIGINT;
  v_share_2 BIGINT;
  v_elem JSONB;
  v_elem_user_id UUID;
  v_elem_amount_text TEXT;
  v_elem_amount_num NUMERIC;
  v_elem_amount BIGINT;
  v_found_1 BOOLEAN := false;
  v_found_2 BOOLEAN := false;
  v_updated_rows INTEGER;
  v_share_count INTEGER;
  v_updated public.expenses%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'Expense ID is required';
  END IF;

  SELECT e.space_id
    INTO v_space_id
    FROM public.expenses e
   WHERE e.id = p_expense_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  -- Parent-first workspace lock BEFORE membership check and state mutation
  PERFORM 1 FROM public.shared_spaces WHERE id = v_space_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  IF NOT public.is_space_member(v_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  SELECT *
    INTO v_existing
    FROM public.expenses e
   WHERE e.id = p_expense_id
     AND e.space_id = v_space_id
   FOR UPDATE;

  IF NOT FOUND OR v_existing.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot edit a deleted expense';
  END IF;

  IF length(v_clean_title) = 0 OR length(v_clean_title) > 150 THEN
    RAISE EXCEPTION 'Expense description must be between 1 and 150 characters';
  END IF;

  IF p_total_amount IS NULL OR p_total_amount <= 0 THEN
    RAISE EXCEPTION 'Total amount must be greater than zero';
  END IF;

  IF p_total_amount > v_max_safe_js THEN
    RAISE EXCEPTION 'Total amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
  END IF;

  IF p_expense_date IS NULL THEN
    RAISE EXCEPTION 'Expense date is required';
  END IF;

  IF p_category_id IS NULL THEN
    RAISE EXCEPTION 'Category ID is required';
  END IF;

  IF p_paid_by_user_id IS NULL THEN
    RAISE EXCEPTION 'Paid by user ID is required';
  END IF;

  IF p_split_mode IS NULL OR p_split_mode NOT IN ('equal', 'custom') THEN
    RAISE EXCEPTION 'Split mode is required and must be equal or custom';
  END IF;

  SELECT ARRAY(
    SELECT sm.user_id
      FROM public.space_members sm
     WHERE sm.space_id = v_space_id
     ORDER BY sm.joined_at ASC, sm.user_id ASC
  ) INTO v_member_ids;

  IF COALESCE(array_length(v_member_ids, 1), 0) <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members';
  END IF;

  IF NOT (p_paid_by_user_id = ANY(v_member_ids)) THEN
    RAISE EXCEPTION 'Payer must be an active member of this workspace';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.categories c
     WHERE c.id = p_category_id
       AND c.space_id = v_space_id
       AND (c.is_active = true OR c.id = v_existing.category_id)
  ) THEN
    RAISE EXCEPTION 'Category not found or inactive in this workspace';
  END IF;

  IF p_split_mode = 'equal' THEN
    v_share_1 := p_total_amount / 2;
    v_share_2 := p_total_amount - v_share_1;
  ELSE
    IF p_shares IS NULL OR jsonb_typeof(p_shares) <> 'array' OR jsonb_array_length(p_shares) <> 2 THEN
      RAISE EXCEPTION 'Custom split requires exactly 2 share entries';
    END IF;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_shares)
    LOOP
      IF jsonb_typeof(v_elem) <> 'object' THEN
        RAISE EXCEPTION 'Each custom share entry must be a JSON object';
      END IF;

      v_elem_user_id := NULLIF(btrim(COALESCE(v_elem ->> 'user_id', '')), '')::UUID;
      IF v_elem_user_id IS NULL THEN
        RAISE EXCEPTION 'Each custom share entry must include user_id';
      END IF;

      v_elem_amount_text := btrim(COALESCE(v_elem ->> 'share_amount', ''));
      IF v_elem_amount_text !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'Custom share amounts must be non-negative whole Rupiah integers';
      END IF;

      IF length(v_elem_amount_text) > 16 THEN
        RAISE EXCEPTION 'Custom share amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
      END IF;

      v_elem_amount_num := v_elem_amount_text::NUMERIC;
      IF v_elem_amount_num > v_max_safe_js_num THEN
        RAISE EXCEPTION 'Custom share amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js;
      END IF;

      v_elem_amount := v_elem_amount_num::BIGINT;

      IF v_elem_user_id = v_member_ids[1] AND NOT v_found_1 THEN
        v_share_1 := v_elem_amount;
        v_found_1 := true;
      ELSIF v_elem_user_id = v_member_ids[2] AND NOT v_found_2 THEN
        v_share_2 := v_elem_amount;
        v_found_2 := true;
      ELSE
        RAISE EXCEPTION 'Custom shares must reference both active workspace members once each';
      END IF;
    END LOOP;

    IF NOT (v_found_1 AND v_found_2) THEN
      RAISE EXCEPTION 'Custom shares must include both active workspace members';
    END IF;

    IF (v_share_1::NUMERIC + v_share_2::NUMERIC) <> p_total_amount::NUMERIC THEN
      RAISE EXCEPTION 'Total shares (%) must equal total expense amount (%)', (v_share_1::NUMERIC + v_share_2::NUMERIC), p_total_amount;
    END IF;
  END IF;

  UPDATE public.expenses
     SET title = v_clean_title,
         total_amount = p_total_amount,
         expense_date = p_expense_date,
         category_id = p_category_id,
         paid_by_user_id = p_paid_by_user_id,
         split_mode = p_split_mode,
         note = v_clean_note,
         updated_by = v_user_id
   WHERE id = p_expense_id
  RETURNING * INTO v_updated;

  IF v_member_ids[1] < v_member_ids[2] THEN
    UPDATE public.expense_shares
       SET share_amount = v_share_1
     WHERE expense_id = p_expense_id AND user_id = v_member_ids[1];
    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
    IF v_updated_rows <> 1 THEN
      RAISE EXCEPTION 'Expense share integrity failure: expected 1 updated row for member %, got %', v_member_ids[1], v_updated_rows;
    END IF;

    UPDATE public.expense_shares
       SET share_amount = v_share_2
     WHERE expense_id = p_expense_id AND user_id = v_member_ids[2];
    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
    IF v_updated_rows <> 1 THEN
      RAISE EXCEPTION 'Expense share integrity failure: expected 1 updated row for member %, got %', v_member_ids[2], v_updated_rows;
    END IF;
  ELSE
    UPDATE public.expense_shares
       SET share_amount = v_share_2
     WHERE expense_id = p_expense_id AND user_id = v_member_ids[2];
    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
    IF v_updated_rows <> 1 THEN
      RAISE EXCEPTION 'Expense share integrity failure: expected 1 updated row for member %, got %', v_member_ids[2], v_updated_rows;
    END IF;

    UPDATE public.expense_shares
       SET share_amount = v_share_1
     WHERE expense_id = p_expense_id AND user_id = v_member_ids[1];
    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
    IF v_updated_rows <> 1 THEN
      RAISE EXCEPTION 'Expense share integrity failure: expected 1 updated row for member %, got %', v_member_ids[1], v_updated_rows;
    END IF;
  END IF;

  SELECT COUNT(*)
    INTO v_share_count
    FROM public.expense_shares es
   WHERE es.expense_id = p_expense_id;

  IF v_share_count <> 2 THEN
    RAISE EXCEPTION 'Expense share integrity failure: expected 2 share rows, found %', v_share_count;
  END IF;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.update_expense(UUID, TEXT, BIGINT, DATE, UUID, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_expense(UUID, TEXT, BIGINT, DATE, UUID, UUID, TEXT, TEXT, JSONB) TO authenticated;

-- 5. Align get_workspace_balance RPC with JavaScript safe integer bounds (+-9007199254740991)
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
  v_min_safe_js CONSTANT NUMERIC := -9007199254740991::NUMERIC;
  v_max_safe_js CONSTANT NUMERIC :=  9007199254740991::NUMERIC;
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

    -- Perform Net Balance arithmetic in NUMERIC before validating symmetric JS safe integer bounds
    v_net_num := v_rec.total_paid_num
               - v_rec.total_shares_num
               + v_rec.settlements_sent_num
               - v_rec.settlements_received_num;

    IF v_rec.total_paid_num < 0 OR v_rec.total_paid_num > v_max_safe_js
       OR v_rec.total_shares_num < 0 OR v_rec.total_shares_num > v_max_safe_js
       OR v_rec.settlements_sent_num < 0 OR v_rec.settlements_sent_num > v_max_safe_js
       OR v_rec.settlements_received_num < 0 OR v_rec.settlements_received_num > v_max_safe_js
       OR v_net_num < v_min_safe_js OR v_net_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Workspace balance calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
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

-- 6. Align create_settlement RPC with JavaScript safe integer bounds (+-9007199254740991)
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
  v_max_safe_js_bigint CONSTANT BIGINT := 9007199254740991;
  v_min_safe_js CONSTANT NUMERIC := -9007199254740991::NUMERIC;
  v_max_safe_js CONSTANT NUMERIC :=  9007199254740991::NUMERIC;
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

  IF p_amount > v_max_safe_js_bigint THEN
    RAISE EXCEPTION 'Settlement amount exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js_bigint;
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

    IF v_rec.total_paid_num < 0 OR v_rec.total_paid_num > v_max_safe_js
       OR v_rec.total_shares_num < 0 OR v_rec.total_shares_num > v_max_safe_js
       OR v_rec.settlements_sent_num < 0 OR v_rec.settlements_sent_num > v_max_safe_js
       OR v_rec.settlements_received_num < 0 OR v_rec.settlements_received_num > v_max_safe_js
       OR v_net_num < v_min_safe_js OR v_net_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Workspace balance calculation exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js_bigint;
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

  IF (v_from_sent_num + p_amount::NUMERIC) > v_max_safe_js
     OR (v_to_recv_num + p_amount::NUMERIC) > v_max_safe_js THEN
    RAISE EXCEPTION 'Settlement aggregation exceeds BIGINT bounds (safe integer limit %)', v_max_safe_js_bigint;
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

-- 7. Align get_monthly_report RPC with JavaScript safe integer bounds (+-9007199254740991)
--    while preserving workspace category isolation, no member composition validation, and event-based reversal.
CREATE OR REPLACE FUNCTION public.get_monthly_report(
  p_space_id UUID,
  p_year INTEGER,
  p_month INTEGER,
  p_trend_months INTEGER DEFAULT 6
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_min_safe_js CONSTANT NUMERIC := -9007199254740991::NUMERIC;
  v_max_safe_js CONSTANT NUMERIC :=  9007199254740991::NUMERIC;
  v_member_count INTEGER;

  v_selected_start_date DATE;
  v_selected_end_date DATE;
  v_prev_start_date DATE;
  v_prev_end_date DATE;
  v_trend_start_date DATE;

  v_settle_start_ts TIMESTAMPTZ;
  v_settle_end_ts TIMESTAMPTZ;

  v_curr_total_num NUMERIC := 0;
  v_curr_count INTEGER := 0;
  v_prev_total_num NUMERIC := 0;
  v_prev_count INTEGER := 0;
  v_amount_change_num NUMERIC := 0;
  v_member_paid_sum_num NUMERIC := 0;
  v_category_sum_num NUMERIC := 0;

  v_active_settle_total_num NUMERIC := 0;
  v_active_settle_count INTEGER := 0;
  v_reversed_settle_total_num NUMERIC := 0;
  v_reversed_settle_count INTEGER := 0;
  v_period_end_active_total_num NUMERIC := 0;
  v_period_end_active_count INTEGER := 0;

  v_categories_json JSONB := '[]'::jsonb;
  v_members_json JSONB := '[]'::jsonb;
  v_trend_json JSONB := '[]'::jsonb;
  v_settlements_json JSONB := '[]'::jsonb;

  v_rec RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  IF p_year IS NULL OR p_year < 2000 OR p_year > 2100 THEN
    RAISE EXCEPTION 'Report year must be between 2000 and 2100';
  END IF;

  IF p_month IS NULL OR p_month < 1 OR p_month > 12 THEN
    RAISE EXCEPTION 'Report month must be between 1 and 12';
  END IF;

  IF p_trend_months IS NULL OR p_trend_months NOT IN (6, 12) THEN
    RAISE EXCEPTION 'Trend period must be 6 or 12 months';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = p_space_id;

  IF v_member_count <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members to generate monthly report (found %)', v_member_count;
  END IF;

  v_selected_start_date := make_date(p_year, p_month, 1);
  v_selected_end_date := (v_selected_start_date + interval '1 month')::DATE;
  v_prev_start_date := (v_selected_start_date - interval '1 month')::DATE;
  v_prev_end_date := v_selected_start_date;
  v_trend_start_date := (v_selected_start_date - make_interval(months => p_trend_months - 1))::DATE;

  v_settle_start_ts := (v_selected_start_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');
  v_settle_end_ts := (v_selected_end_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta');

  -- 1. Selected month & previous month expense overview
  SELECT COALESCE(SUM(e.total_amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_curr_total_num, v_curr_count
    FROM public.expenses e
   WHERE e.space_id = p_space_id
     AND e.deleted_at IS NULL
     AND e.expense_date >= v_selected_start_date
     AND e.expense_date < v_selected_end_date;

  SELECT COALESCE(SUM(e.total_amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_prev_total_num, v_prev_count
    FROM public.expenses e
   WHERE e.space_id = p_space_id
     AND e.deleted_at IS NULL
     AND e.expense_date >= v_prev_start_date
     AND e.expense_date < v_prev_end_date;

  v_amount_change_num := v_curr_total_num - v_prev_total_num;

  IF v_curr_total_num < 0 OR v_curr_total_num > v_max_safe_js
     OR v_prev_total_num < 0 OR v_prev_total_num > v_max_safe_js
     OR v_amount_change_num < v_min_safe_js OR v_amount_change_num > v_max_safe_js THEN
    RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
  END IF;

  -- 2. Category breakdown (enforces workspace category isolation)
  FOR v_rec IN
    SELECT c.id AS category_id,
           c.name AS category_name,
           c.icon AS category_icon,
           COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_amount_num,
           COUNT(*)::INTEGER AS tx_count
      FROM public.expenses e
      JOIN public.categories c
        ON c.id = e.category_id
       AND c.space_id = p_space_id
     WHERE e.space_id = p_space_id
       AND e.deleted_at IS NULL
       AND e.expense_date >= v_selected_start_date
       AND e.expense_date < v_selected_end_date
     GROUP BY c.id, c.name, c.icon
     ORDER BY total_amount_num DESC, c.name ASC, c.id ASC
  LOOP
    IF v_rec.total_amount_num < 0 OR v_rec.total_amount_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_category_sum_num := v_category_sum_num + v_rec.total_amount_num;

    IF v_category_sum_num < 0 OR v_category_sum_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_categories_json := v_categories_json || jsonb_build_object(
      'category_id', v_rec.category_id,
      'category_name', v_rec.category_name,
      'category_icon', v_rec.category_icon,
      'total_amount', v_rec.total_amount_num::BIGINT,
      'transaction_count', v_rec.tx_count
    );
  END LOOP;

  IF v_category_sum_num <> v_curr_total_num THEN
    RAISE EXCEPTION 'Monthly category breakdown invariant violated';
  END IF;

  -- 3. Member spending (ordered owner first, joined_at ASC, user_id ASC)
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
             COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_paid_num,
             COUNT(*)::INTEGER AS paid_count
        FROM public.expenses e
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_selected_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY e.paid_by_user_id
    ),
    share_agg AS (
      SELECT es.user_id,
             COALESCE(SUM(es.share_amount), 0)::NUMERIC AS total_share_num
        FROM public.expense_shares es
        JOIN public.expenses e ON e.id = es.expense_id
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_selected_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY es.user_id
    )
    SELECT m.user_id,
           m.display_name,
           m.role,
           COALESCE(pa.total_paid_num, 0::NUMERIC) AS total_paid_num,
           COALESCE(pa.paid_count, 0) AS paid_count,
           COALESCE(sa.total_share_num, 0::NUMERIC) AS total_share_num
      FROM members m
      LEFT JOIN paid_agg pa ON pa.user_id = m.user_id
      LEFT JOIN share_agg sa ON sa.user_id = m.user_id
     ORDER BY
       CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC,
       m.joined_at ASC,
       m.user_id ASC
  LOOP
    IF v_rec.total_paid_num < 0 OR v_rec.total_paid_num > v_max_safe_js
       OR v_rec.total_share_num < 0 OR v_rec.total_share_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_member_paid_sum_num := v_member_paid_sum_num + v_rec.total_paid_num;

    IF v_member_paid_sum_num < 0 OR v_member_paid_sum_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_members_json := v_members_json || jsonb_build_object(
      'user_id', v_rec.user_id,
      'display_name', v_rec.display_name,
      'role', v_rec.role,
      'total_paid', v_rec.total_paid_num::BIGINT,
      'paid_count', v_rec.paid_count,
      'total_share', v_rec.total_share_num::BIGINT
    );
  END LOOP;

  IF v_member_paid_sum_num <> v_curr_total_num THEN
    RAISE EXCEPTION 'Monthly member spending invariant violated';
  END IF;

  -- 4. Monthly expense trend (6 or 12 months ending at selected month)
  FOR v_rec IN
    WITH months AS (
      SELECT gs::DATE AS month_start
        FROM generate_series(
          v_trend_start_date::TIMESTAMP,
          v_selected_start_date::TIMESTAMP,
          interval '1 month'
        ) AS gs
    ),
    monthly_agg AS (
      SELECT date_trunc('month', e.expense_date)::DATE AS month_start,
             COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_expense_num,
             COUNT(*)::INTEGER AS tx_count
        FROM public.expenses e
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
         AND e.expense_date >= v_trend_start_date
         AND e.expense_date < v_selected_end_date
       GROUP BY date_trunc('month', e.expense_date)::DATE
    )
    SELECT to_char(m.month_start, 'YYYY-MM') AS year_month,
           COALESCE(ma.total_expense_num, 0::NUMERIC) AS total_expense_num,
           COALESCE(ma.tx_count, 0) AS tx_count
      FROM months m
      LEFT JOIN monthly_agg ma ON ma.month_start = m.month_start
     ORDER BY m.month_start ASC
  LOOP
    IF v_rec.total_expense_num < 0 OR v_rec.total_expense_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_trend_json := v_trend_json || jsonb_build_object(
      'year_month', v_rec.year_month,
      'total_expense', v_rec.total_expense_num::BIGINT,
      'transaction_count', v_rec.tx_count
    );
  END LOOP;

  -- 5. Event-based monthly settlement summary & history (Asia/Jakarta boundaries)
  FOR v_rec IN
    SELECT s.id,
           s.from_user_id,
           pf.display_name AS from_display_name,
           s.to_user_id,
           pt.display_name AS to_display_name,
           s.amount,
           s.settled_at,
           s.note,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN 'reversed'
             ELSE 'active'
           END AS effective_status,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversed_at
             ELSE NULL
           END AS effective_reversed_at,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversed_by
             ELSE NULL
           END AS effective_reversed_by,
           CASE
             WHEN s.status = 'reversed' AND s.reversed_at < v_settle_end_ts THEN s.reversal_reason
             ELSE NULL
           END AS effective_reversal_reason,
           CASE
             WHEN s.status = 'reversed'
                  AND s.reversed_at >= v_settle_start_ts
                  AND s.reversed_at < v_settle_end_ts THEN s.reversed_at
             ELSE s.settled_at
           END AS event_at
      FROM public.settlements s
      JOIN public.profiles pf ON pf.id = s.from_user_id
      JOIN public.profiles pt ON pt.id = s.to_user_id
     WHERE s.space_id = p_space_id
       AND (
         (s.settled_at >= v_settle_start_ts AND s.settled_at < v_settle_end_ts)
         OR
         (s.status = 'reversed' AND s.reversed_at >= v_settle_start_ts AND s.reversed_at < v_settle_end_ts)
       )
     ORDER BY event_at DESC, s.created_at DESC, s.id DESC
  LOOP
    IF v_rec.amount IS NULL OR v_rec.amount::NUMERIC <= 0 OR v_rec.amount::NUMERIC > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    IF v_rec.effective_status = 'active' THEN
      v_active_settle_total_num := v_active_settle_total_num + v_rec.amount::NUMERIC;
      v_active_settle_count := v_active_settle_count + 1;
    ELSE
      v_reversed_settle_total_num := v_reversed_settle_total_num + v_rec.amount::NUMERIC;
      v_reversed_settle_count := v_reversed_settle_count + 1;
    END IF;

    IF v_active_settle_total_num < 0 OR v_active_settle_total_num > v_max_safe_js
       OR v_reversed_settle_total_num < 0 OR v_reversed_settle_total_num > v_max_safe_js THEN
      RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
    END IF;

    v_settlements_json := v_settlements_json || jsonb_build_object(
      'id', v_rec.id,
      'from_user_id', v_rec.from_user_id,
      'from_display_name', v_rec.from_display_name,
      'to_user_id', v_rec.to_user_id,
      'to_display_name', v_rec.to_display_name,
      'amount', v_rec.amount,
      'settled_at', v_rec.settled_at,
      'note', v_rec.note,
      'status', v_rec.effective_status,
      'reversed_at', v_rec.effective_reversed_at,
      'reversed_by', v_rec.effective_reversed_by,
      'reversal_reason', v_rec.effective_reversal_reason
    );
  END LOOP;

  -- Cumulative active settlements as of period end (v_settle_end_ts)
  SELECT COALESCE(SUM(s.amount), 0)::NUMERIC,
         COUNT(*)::INTEGER
    INTO v_period_end_active_total_num, v_period_end_active_count
    FROM public.settlements s
   WHERE s.space_id = p_space_id
     AND s.settled_at < v_settle_end_ts
     AND (
       s.status = 'active'
       OR (s.status = 'reversed' AND s.reversed_at >= v_settle_end_ts)
     );

  IF v_period_end_active_total_num < 0 OR v_period_end_active_total_num > v_max_safe_js THEN
    RAISE EXCEPTION 'Monthly report calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)';
  END IF;

  RETURN jsonb_build_object(
    'overview', jsonb_build_object(
      'year', p_year,
      'month', p_month,
      'year_month', to_char(v_selected_start_date, 'YYYY-MM'),
      'total_expense', v_curr_total_num::BIGINT,
      'transaction_count', v_curr_count,
      'previous_total_expense', v_prev_total_num::BIGINT,
      'previous_transaction_count', v_prev_count,
      'amount_change', v_amount_change_num::BIGINT
    ),
    'categories', v_categories_json,
    'members', v_members_json,
    'trend', v_trend_json,
    'settlement_summary', jsonb_build_object(
      'active_total', v_active_settle_total_num::BIGINT,
      'active_count', v_active_settle_count,
      'reversed_total', v_reversed_settle_total_num::BIGINT,
      'reversed_count', v_reversed_settle_count,
      'period_end_active_total', v_period_end_active_total_num::BIGINT,
      'period_end_active_count', v_period_end_active_count
    ),
    'settlements', v_settlements_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_monthly_report(UUID, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_monthly_report(UUID, INTEGER, INTEGER, INTEGER) TO authenticated;
