-- 0005_fix_expense_integrity_trigger.sql
-- Fixes PL/pgSQL record field resolution error ("record new has no field expense_id")
-- in public.enforce_expense_shares_integrity() when executed by trg_expenses_integrity_deferred.

CREATE OR REPLACE FUNCTION public.enforce_expense_shares_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_expense_id UUID;
  v_expense public.expenses%ROWTYPE;
  v_member_count INTEGER;
  v_share_count INTEGER;
  v_share_sum BIGINT;
  v_min_share BIGINT;
  v_matching_members INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    IF TG_OP = 'DELETE' THEN
      v_expense_id := OLD.id;
    ELSE
      v_expense_id := NEW.id;
    END IF;
  ELSIF TG_TABLE_NAME = 'expense_shares' THEN
    IF TG_OP = 'DELETE' THEN
      v_expense_id := OLD.expense_id;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.expense_id IS DISTINCT FROM OLD.expense_id THEN
        RAISE EXCEPTION 'Changing expense_id on expense_shares is not allowed';
      END IF;
      v_expense_id := NEW.expense_id;
    ELSE
      v_expense_id := NEW.expense_id;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported table % for enforce_expense_shares_integrity', TG_TABLE_NAME;
  END IF;

  SELECT *
    INTO v_expense
    FROM public.expenses e
   WHERE e.id = v_expense_id;

  IF NOT FOUND OR v_expense.deleted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = v_expense.space_id;

  IF v_member_count <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members to record an expense';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.space_members sm
     WHERE sm.space_id = v_expense.space_id
       AND sm.user_id = v_expense.paid_by_user_id
  ) THEN
    RAISE EXCEPTION 'paid_by_user_id must belong to an active member of the workspace';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(es.share_amount), 0), MIN(es.share_amount)
    INTO v_share_count, v_share_sum, v_min_share
    FROM public.expense_shares es
   WHERE es.expense_id = v_expense.id;

  IF v_share_count <> 2 THEN
    RAISE EXCEPTION 'Active expense must have exactly 2 expense_shares (found %)', v_share_count;
  END IF;

  IF v_min_share < 0 THEN
    RAISE EXCEPTION 'Share amounts cannot be negative';
  END IF;

  IF v_share_sum <> v_expense.total_amount THEN
    RAISE EXCEPTION 'Sum of expense_shares (%) must equal total_amount (%)', v_share_sum, v_expense.total_amount;
  END IF;

  SELECT COUNT(*)
    INTO v_matching_members
    FROM public.expense_shares es
    JOIN public.space_members sm
      ON sm.space_id = v_expense.space_id
     AND sm.user_id = es.user_id
   WHERE es.expense_id = v_expense.id;

  IF v_matching_members <> 2 THEN
    RAISE EXCEPTION 'Both expense_shares must reference the 2 active members of the workspace';
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_expense_shares_integrity() FROM PUBLIC, anon, authenticated;
