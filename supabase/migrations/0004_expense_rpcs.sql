-- 0004_expense_rpcs.sql
-- Shared Expense MVP (Phase 2): Transactional Expense & Category RPCs
-- Security & Data Integrity Hardened:
--   - Explicit NULL validation on p_split_mode, p_paid_by_user_id, and required IDs
--   - Parent-first shared_spaces FOR UPDATE lock BEFORE membership & state validation
--   - Explicit ROW_COUNT verification on every expense_shares update
--   - Deterministic 2-member share ordering (space_members represents active MVP members)

-- 1. Create Expense with atomic 2-member expense_shares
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
  v_clean_title TEXT := btrim(COALESCE(p_title, ''));
  v_clean_note TEXT := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_member_ids UUID[];
  v_share_1 BIGINT;
  v_share_2 BIGINT;
  v_elem JSONB;
  v_elem_user_id UUID;
  v_elem_amount_text TEXT;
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

      v_elem_amount := v_elem_amount_text::BIGINT;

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

    IF (v_share_1 + v_share_2) <> p_total_amount THEN
      RAISE EXCEPTION 'Total shares (%) must equal total expense amount (%)', (v_share_1 + v_share_2), p_total_amount;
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

-- 2. Update Expense with atomic 2-member expense_shares update & ROW_COUNT verification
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

      v_elem_amount := v_elem_amount_text::BIGINT;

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

    IF (v_share_1 + v_share_2) <> p_total_amount THEN
      RAISE EXCEPTION 'Total shares (%) must equal total expense amount (%)', (v_share_1 + v_share_2), p_total_amount;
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

  -- Update both shares deterministically by user_id ASC and verify ROW_COUNT = 1 each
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

-- 3. Soft Delete Expense (preserves historical record, excludes from active queries)
CREATE OR REPLACE FUNCTION public.soft_delete_expense(p_expense_id UUID)
RETURNS public.expenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_space_id UUID;
  v_existing public.expenses%ROWTYPE;
  v_deleted public.expenses%ROWTYPE;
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

  -- Parent-first workspace lock BEFORE membership verification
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
    RAISE EXCEPTION 'Expense has already been deleted';
  END IF;

  UPDATE public.expenses
     SET deleted_at = now(),
         updated_by = v_user_id
   WHERE id = p_expense_id
  RETURNING * INTO v_deleted;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_expense(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_expense(UUID) TO authenticated;

-- 4. Manage Categories in Settings (create, rename, toggle_active, delete if unused)
CREATE OR REPLACE FUNCTION public.manage_category(
  p_space_id UUID,
  p_action TEXT,
  p_category_id UUID DEFAULT NULL,
  p_name TEXT DEFAULT NULL,
  p_icon TEXT DEFAULT 'tag',
  p_is_active BOOLEAN DEFAULT true
)
RETURNS public.categories
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_name TEXT := btrim(COALESCE(p_name, ''));
  v_clean_icon TEXT := COALESCE(NULLIF(btrim(COALESCE(p_icon, '')), ''), 'tag');
  v_active_count INTEGER;
  v_cat public.categories%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  -- Parent-first workspace lock BEFORE membership verification
  PERFORM 1 FROM public.shared_spaces WHERE id = p_space_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  IF p_action IS NULL THEN
    RAISE EXCEPTION 'Category action is required';
  END IF;

  IF p_action = 'create' THEN
    IF length(v_clean_name) = 0 OR length(v_clean_name) > 60 THEN
      RAISE EXCEPTION 'Category name must be between 1 and 60 characters';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM public.categories c
       WHERE c.space_id = p_space_id
         AND lower(c.name) = lower(v_clean_name)
    ) THEN
      RAISE EXCEPTION 'Category with this name already exists';
    END IF;

    INSERT INTO public.categories (space_id, name, icon, is_active)
    VALUES (p_space_id, v_clean_name, left(v_clean_icon, 50), true)
    RETURNING * INTO v_cat;

    RETURN v_cat;

  ELSIF p_action = 'rename' THEN
    IF p_category_id IS NULL THEN
      RAISE EXCEPTION 'Category ID is required';
    END IF;

    IF length(v_clean_name) = 0 OR length(v_clean_name) > 60 THEN
      RAISE EXCEPTION 'Category name must be between 1 and 60 characters';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM public.categories c
       WHERE c.space_id = p_space_id
         AND lower(c.name) = lower(v_clean_name)
         AND c.id <> p_category_id
    ) THEN
      RAISE EXCEPTION 'Category with this name already exists';
    END IF;

    UPDATE public.categories
       SET name = v_clean_name,
           icon = left(v_clean_icon, 50)
     WHERE id = p_category_id
       AND space_id = p_space_id
    RETURNING * INTO v_cat;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found in this workspace';
    END IF;

    RETURN v_cat;

  ELSIF p_action = 'toggle_active' THEN
    IF p_category_id IS NULL THEN
      RAISE EXCEPTION 'Category ID is required';
    END IF;

    IF p_is_active IS NULL THEN
      RAISE EXCEPTION 'Active status (p_is_active) is required';
    END IF;

    SELECT *
      INTO v_cat
      FROM public.categories c
     WHERE c.id = p_category_id
       AND c.space_id = p_space_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found in this workspace';
    END IF;

    IF p_is_active = false AND v_cat.is_active = true THEN
      SELECT COUNT(*)
        INTO v_active_count
        FROM public.categories c
       WHERE c.space_id = p_space_id
         AND c.is_active = true;

      IF v_active_count <= 1 THEN
        RAISE EXCEPTION 'At least one active category must remain in the workspace';
      END IF;
    END IF;

    UPDATE public.categories
       SET is_active = p_is_active
     WHERE id = p_category_id
       AND space_id = p_space_id
    RETURNING * INTO v_cat;

    RETURN v_cat;

  ELSIF p_action = 'delete' THEN
    IF p_category_id IS NULL THEN
      RAISE EXCEPTION 'Category ID is required';
    END IF;

    SELECT *
      INTO v_cat
      FROM public.categories c
     WHERE c.id = p_category_id
       AND c.space_id = p_space_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found in this workspace';
    END IF;

    IF EXISTS (
      SELECT 1
        FROM public.expenses e
       WHERE e.category_id = p_category_id
    ) THEN
      RAISE EXCEPTION 'Used categories cannot be permanently deleted; deactivate it instead';
    END IF;

    IF v_cat.is_active = true THEN
      SELECT COUNT(*)
        INTO v_active_count
        FROM public.categories c
       WHERE c.space_id = p_space_id
         AND c.is_active = true;

      IF v_active_count <= 1 THEN
        RAISE EXCEPTION 'At least one active category must remain in the workspace';
      END IF;
    END IF;

    DELETE FROM public.categories
     WHERE id = p_category_id
       AND space_id = p_space_id
    RETURNING * INTO v_cat;

    RETURN v_cat;
  ELSE
    RAISE EXCEPTION 'Invalid category action';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_category(UUID, TEXT, UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_category(UUID, TEXT, UUID, TEXT, TEXT, BOOLEAN) TO authenticated;
