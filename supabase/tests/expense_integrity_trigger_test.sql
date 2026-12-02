-- supabase/tests/expense_integrity_trigger_test.sql
-- Non-destructive verification suite for public.enforce_expense_shares_integrity()
-- Run in Supabase SQL Editor AFTER applying 0005_fix_expense_integrity_trigger.sql.
-- Wrapped in BEGIN ... ROLLBACK so zero test data persists in your database.
-- Precondition: At least one 2-member workspace exists in public.shared_spaces / public.space_members.

BEGIN;

DO $$
DECLARE
  v_space_id UUID;
  v_user_a UUID;
  v_user_b UUID;
  v_cat_id UUID;
  v_expense_id UUID;
  v_other_expense_id UUID;
BEGIN
  -- Locate an existing 2-member workspace for isolated in-transaction testing
  SELECT sm.space_id
    INTO v_space_id
    FROM public.space_members sm
   GROUP BY sm.space_id
  HAVING COUNT(*) = 2
   LIMIT 1;

  IF v_space_id IS NULL THEN
    RAISE EXCEPTION 'Precondition failed: create a 2-member workspace first before running this test script';
  END IF;

  SELECT sm.user_id
    INTO v_user_a
    FROM public.space_members sm
   WHERE sm.space_id = v_space_id
   ORDER BY sm.joined_at ASC, sm.user_id ASC
   LIMIT 1;

  SELECT sm.user_id
    INTO v_user_b
    FROM public.space_members sm
   WHERE sm.space_id = v_space_id
   ORDER BY sm.joined_at ASC, sm.user_id ASC
   OFFSET 1
   LIMIT 1;

  SELECT c.id
    INTO v_cat_id
    FROM public.categories c
   WHERE c.space_id = v_space_id
     AND c.is_active = true
   LIMIT 1;

  -- Test A: Insert expense + two valid shares -> MUST SUCCEED
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Test A Equal', 100001, CURRENT_DATE, v_cat_id,
    v_user_a, 'equal', v_user_a, v_user_a
  )
  RETURNING id INTO v_expense_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES
    (v_expense_id, v_user_a, 50000),
    (v_expense_id, v_user_b, 50001);

  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE NOTICE 'PASS Test A: Insert expense with 2 valid shares succeeded';

  -- Test B: Update expense total and both shares -> MUST SUCCEED
  SET CONSTRAINTS ALL DEFERRED;
  UPDATE public.expenses
     SET total_amount = 120000, updated_by = v_user_b
   WHERE id = v_expense_id;

  UPDATE public.expense_shares
     SET share_amount = 70000
   WHERE expense_id = v_expense_id AND user_id = v_user_a;

  UPDATE public.expense_shares
     SET share_amount = 50000
   WHERE expense_id = v_expense_id AND user_id = v_user_b;

  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE NOTICE 'PASS Test B: Update expense and shares succeeded';

  -- Test C: Total shares != total expense -> MUST ROLLBACK subtransaction
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    UPDATE public.expense_shares
       SET share_amount = 60000
     WHERE expense_id = v_expense_id AND user_id = v_user_a;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'FAIL Test C: Mismatched shares sum should have failed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Sum of expense_shares%' THEN
      RAISE NOTICE 'PASS Test C: Mismatched shares rejected (%)', SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;

  -- Test D: One share missing on insert -> MUST ROLLBACK subtransaction
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Test D Missing Share', 50000, CURRENT_DATE, v_cat_id,
      v_user_a, 'equal', v_user_a, v_user_a
    )
    RETURNING id INTO v_other_expense_id;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES (v_other_expense_id, v_user_a, 50000);

    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'FAIL Test D: Missing second share should have failed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Active expense must have exactly 2 expense_shares%' THEN
      RAISE NOTICE 'PASS Test D: Missing share rejected (%)', SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;

  -- Test F: Deleting one share of active expense -> MUST ROLLBACK subtransaction
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    DELETE FROM public.expense_shares
     WHERE expense_id = v_expense_id AND user_id = v_user_b;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'FAIL Test F: Deleting a share from active expense should have failed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Active expense must have exactly 2 expense_shares%' THEN
      RAISE NOTICE 'PASS Test F: Share deletion rejected (%)', SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;

  -- Test E: Soft delete expense -> MUST SUCCEED
  UPDATE public.expenses
     SET deleted_at = now(), updated_by = v_user_a
   WHERE id = v_expense_id;

  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE NOTICE 'PASS Test E: Soft delete expense succeeded';
END $$;

ROLLBACK;
