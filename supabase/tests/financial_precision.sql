-- supabase/tests/financial_precision.sql
-- Non-destructive verification suite for 0009_financial_precision_cap.sql.
-- Run in Supabase SQL Editor AFTER applying 0009_financial_precision_cap.sql.
-- Wrapped in BEGIN ... ROLLBACK so zero test rows persist in your database.

BEGIN;

DO $$
DECLARE
  v_max_safe_js CONSTANT BIGINT := 9007199254740991;
  v_over_safe_js CONSTANT BIGINT := 9007199254740992;
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_user_c UUID := gen_random_uuid();
  v_space_id UUID;
  v_space_agg_id UUID;
  v_cat_id UUID;
  v_cat_agg_id UUID;
  v_exp_max public.expenses%ROWTYPE;
  v_exp_updated public.expenses%ROWTYPE;
  v_settle_max public.settlements%ROWTYPE;
  v_owner_bal RECORD;
  v_member_bal RECORD;
  v_report JSONB;
  v_proc_ok BOOLEAN;
BEGIN
  -- Setup isolated synthetic users & workspaces
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    (v_user_a, 'authenticated', 'authenticated', 'prec-a@example.local', '{"display_name":"Prec A"}'::jsonb),
    (v_user_b, 'authenticated', 'authenticated', 'prec-b@example.local', '{"display_name":"Prec B"}'::jsonb),
    (v_user_c, 'authenticated', 'authenticated', 'prec-c@example.local', '{"display_name":"Prec C Outsider"}'::jsonb);

  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Precision Space 1', 'IDR', v_user_a)
  RETURNING id INTO v_space_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_space_id, v_user_a, 'owner', now() - interval '2 minutes'),
    (v_space_id, v_user_b, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_id, 'General', 'tag', true)
  RETURNING id INTO v_cat_id;

  -- Second isolated workspace for aggregate overflow tests
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    ('10000000-0000-4000-8000-000000000001'::UUID, 'authenticated', 'authenticated', 'prec-o1@example.local', '{"display_name":"Agg A"}'::jsonb),
    ('10000000-0000-4000-8000-000000000002'::UUID, 'authenticated', 'authenticated', 'prec-o2@example.local', '{"display_name":"Agg B"}'::jsonb)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Precision Aggregate Space', 'IDR', '10000000-0000-4000-8000-000000000001'::UUID)
  RETURNING id INTO v_space_agg_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_space_agg_id, '10000000-0000-4000-8000-000000000001'::UUID, 'owner', now() - interval '2 minutes'),
    (v_space_agg_id, '10000000-0000-4000-8000-000000000002'::UUID, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_agg_id, 'Agg Cat', 'tag', true)
  RETURNING id INTO v_cat_agg_id;

  -- ============================================================================
  -- Test 1: Exact MAX_SAFE_INTEGER (9007199254740991) accepted across Expense, Balance, Report & Settlement
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    -- User A pays full MAX_SAFE_INTEGER, custom split 0 to A / MAX_SAFE_INTEGER to B
    -- => B owes A exact MAX_SAFE_INTEGER (positive A = +9007199254740991, negative B = -9007199254740991)
    SELECT *
      INTO STRICT v_exp_max
      FROM public.create_expense(
        v_space_id,
        'Exact Safe Max',
        v_max_safe_js,
        DATE '2026-07-10',
        v_cat_id,
        v_user_a,
        'custom',
        NULL,
        jsonb_build_array(
          jsonb_build_object('user_id', v_user_a::text, 'share_amount', 0),
          jsonb_build_object('user_id', v_user_b::text, 'share_amount', v_max_safe_js)
        )
      );

    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    IF v_exp_max.total_amount IS DISTINCT FROM v_max_safe_js THEN
      RAISE EXCEPTION 'FAIL Test 1a: expected %, got %', v_max_safe_js, v_exp_max.total_amount;
    END IF;

    SELECT * INTO STRICT v_owner_bal FROM public.get_workspace_balance(v_space_id) WHERE user_id = v_user_a;
    SELECT * INTO STRICT v_member_bal FROM public.get_workspace_balance(v_space_id) WHERE user_id = v_user_b;

    IF v_owner_bal.net_balance IS DISTINCT FROM v_max_safe_js
       OR v_member_bal.net_balance IS DISTINCT FROM (-v_max_safe_js) THEN
      RAISE EXCEPTION 'FAIL Test 1b: balance mismatch owner=%, member=%', v_owner_bal.net_balance, v_member_bal.net_balance;
    END IF;

    v_report := public.get_monthly_report(v_space_id, 2026, 7, 6);
    IF (v_report #>> '{overview,total_expense}')::BIGINT IS DISTINCT FROM v_max_safe_js THEN
      RAISE EXCEPTION 'FAIL Test 1c: monthly report total_expense mismatch %', v_report -> 'overview';
    END IF;

    -- Switch to User B (debtor) to settle exact MAX_SAFE_INTEGER
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    SELECT *
      INTO STRICT v_settle_max
      FROM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        v_max_safe_js,
        gen_random_uuid(),
        TIMESTAMPTZ '2026-07-11 10:00:00+07',
        'Max safe settlement'
      );

    IF v_settle_max.amount IS DISTINCT FROM v_max_safe_js THEN
      RAISE EXCEPTION 'FAIL Test 1d: settlement amount mismatch %', v_settle_max.amount;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 1: Exact MAX_SAFE_INTEGER (9007199254740991) accepted cleanly across all RPCs';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 2, 3, 4, 8: Reject MAX_SAFE_INTEGER + 1 (9007199254740992) on create/update/shares/settlement/table checks
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    -- Test 2a: create_expense above MAX_SAFE_INTEGER
    BEGIN
      PERFORM public.create_expense(
        v_space_id, 'Over Max', v_over_safe_js, DATE '2026-07-12', v_cat_id, v_user_a, 'equal'
      );
      RAISE EXCEPTION 'FAIL Test 2a: create_expense should reject 9007199254740992';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%safe integer limit%' AND SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    -- Test 3: custom share above MAX_SAFE_INTEGER (and huge 20-digit string) in create_expense
    BEGIN
      PERFORM public.create_expense(
        v_space_id,
        'Over Share',
        v_max_safe_js,
        DATE '2026-07-12',
        v_cat_id,
        v_user_a,
        'custom',
        NULL,
        jsonb_build_array(
          jsonb_build_object('user_id', v_user_a::text, 'share_amount', 0),
          jsonb_build_object('user_id', v_user_b::text, 'share_amount', '9007199254740992')
        )
      );
      RAISE EXCEPTION 'FAIL Test 3a: share_amount 9007199254740992 should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%safe integer limit%' AND SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    BEGIN
      PERFORM public.create_expense(
        v_space_id,
        'Over Share 20 Digits',
        100000,
        DATE '2026-07-12',
        v_cat_id,
        v_user_a,
        'custom',
        NULL,
        jsonb_build_array(
          jsonb_build_object('user_id', v_user_a::text, 'share_amount', 0),
          jsonb_build_object('user_id', v_user_b::text, 'share_amount', '99999999999999999999')
        )
      );
      RAISE EXCEPTION 'FAIL Test 3b: 20-digit share_amount should fail cleanly';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%safe integer limit%' AND SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    -- Test 8: update_expense above MAX_SAFE_INTEGER must fail & preserve historical row v_exp_max
    BEGIN
      PERFORM public.update_expense(
        v_exp_max.id, 'Attempt Over Update', v_over_safe_js, DATE '2026-07-10', v_cat_id, v_user_a, 'equal'
      );
      RAISE EXCEPTION 'FAIL Test 8: update_expense must reject 9007199254740992';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%safe integer limit%' AND SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    -- Test 4: create_settlement above MAX_SAFE_INTEGER
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, v_over_safe_js, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 4: create_settlement must reject 9007199254740992';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%safe integer limit%' AND SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;

    -- Test 10 check: verify v_exp_max untouched (still exact MAX_SAFE_INTEGER & 'Exact Safe Max')
    SELECT * INTO STRICT v_exp_updated FROM public.expenses WHERE id = v_exp_max.id;
    IF v_exp_updated.total_amount IS DISTINCT FROM v_max_safe_js
       OR v_exp_updated.title IS DISTINCT FROM 'Exact Safe Max' THEN
      RAISE EXCEPTION 'FAIL Test 10: historical row mutated unexpectedly %', v_exp_updated;
    END IF;

    -- Direct table CHECK constraints block unsafe direct inserts
    BEGIN
      INSERT INTO public.expenses (
        space_id, title, total_amount, expense_date, category_id,
        paid_by_user_id, split_mode, created_by, updated_by
      )
      VALUES (
        v_space_id, 'Direct Unsafe', v_over_safe_js, DATE '2026-07-12', v_cat_id,
        v_user_a, 'equal', v_user_a, v_user_a
      );
      RAISE EXCEPTION 'FAIL Test 2b: expenses CHECK constraint should block 9007199254740992';
    EXCEPTION WHEN check_violation THEN
      NULL;
    END;

    BEGIN
      INSERT INTO public.settlements (
        space_id, from_user_id, to_user_id, amount, settled_at,
        status, client_request_id, created_by
      )
      VALUES (
        v_space_id, v_user_b, v_user_a, v_over_safe_js, now(),
        'active', gen_random_uuid(), v_user_b
      );
      RAISE EXCEPTION 'FAIL Test 4b: settlements CHECK constraint should block 9007199254740992';
    EXCEPTION WHEN check_violation THEN
      NULL;
    END;

    RAISE NOTICE 'PASS Tests 2, 3, 4, 8, 10: Safe integer + 1 rejected by RPCs & CHECK constraints without mutating old data';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 5, 6, 7: Aggregate overflow (balance, monthly report, negative net_balance & negative amount_change)
  -- ============================================================================
  BEGIN
    -- Two valid expenses of 5,000,000,000,000,000 each (<= 9007199254740991)
    -- Owner pays both; Member share = 5,000,000,000,000,000 each -> sum = 10,000,000,000,000,000 (> 9007199254740991!)
    -- => Member net_balance = -10,000,000,000,000,000 (< -9007199254740991!)
    -- => Next month (2026-09) has 0 expenses => amount_change = -10,000,000,000,000,000 (< -9007199254740991!)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', '10000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
    SET LOCAL ROLE authenticated;

    -- Ensure deferrable share-integrity triggers are in DEFERRED mode during create_expense()
    SET CONSTRAINTS ALL DEFERRED;

    PERFORM public.create_expense(
      v_space_agg_id,
      'Half Max 1',
      5000000000000000,
      DATE '2026-08-01',
      v_cat_agg_id,
      '10000000-0000-4000-8000-000000000001'::UUID,
      'custom',
      NULL,
      jsonb_build_array(
        jsonb_build_object('user_id', '10000000-0000-4000-8000-000000000001', 'share_amount', 0),
        jsonb_build_object('user_id', '10000000-0000-4000-8000-000000000002', 'share_amount', 5000000000000000)
      )
    );

    PERFORM public.create_expense(
      v_space_agg_id,
      'Half Max 2',
      5000000000000000,
      DATE '2026-08-02',
      v_cat_agg_id,
      '10000000-0000-4000-8000-000000000001'::UUID,
      'custom',
      NULL,
      jsonb_build_array(
        jsonb_build_object('user_id', '10000000-0000-4000-8000-000000000001', 'share_amount', 0),
        jsonb_build_object('user_id', '10000000-0000-4000-8000-000000000002', 'share_amount', 5000000000000000)
      )
    );

    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    -- Test 5 & 7a: Aggregate balance overflow & negative net_balance < -9007199254740991
    BEGIN
      PERFORM * FROM public.get_workspace_balance(v_space_agg_id);
      RAISE EXCEPTION 'FAIL Test 5/7a: get_workspace_balance must reject aggregate > 9007199254740991';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    -- Test 6: Monthly report aggregate > 9007199254740991 (2026-08)
    BEGIN
      PERFORM public.get_monthly_report(v_space_agg_id, 2026, 8, 6);
      RAISE EXCEPTION 'FAIL Test 6: get_monthly_report 2026-08 must reject sum > 9007199254740991';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    -- Test 7b: Monthly report negative amount_change < -9007199254740991 (2026-09: curr=0, prev=10000000000000000)
    BEGIN
      PERFORM public.get_monthly_report(v_space_agg_id, 2026, 9, 6);
      RAISE EXCEPTION 'FAIL Test 7b: get_monthly_report 2026-09 must reject negative bounds overflow';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Tests 5, 6, 7: Aggregate positive & negative overflows rejected cleanly';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 9: Verify security posture (SECURITY DEFINER, search_path='', anon/non-member rejected)
  -- ============================================================================
  SELECT bool_and(p.prosecdef AND array_to_string(p.proconfig, ',') LIKE '%search_path=%')
    INTO v_proc_ok
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'create_expense',
       'update_expense',
       'get_workspace_balance',
       'create_settlement',
       'get_monthly_report'
     );

  IF NOT COALESCE(v_proc_ok, false) THEN
    RAISE EXCEPTION 'FAIL Test 9a: one or more RPCs lost SECURITY DEFINER or search_path=""';
  END IF;

  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_c::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.create_expense(
        v_space_id, 'Intruder', 1000, DATE '2026-07-12', v_cat_id, v_user_a, 'equal'
      );
      RAISE EXCEPTION 'FAIL Test 9b: outsider must be rejected';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Access denied%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;

    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 7, 6);
      RAISE EXCEPTION 'FAIL Test 9c: anon must be denied';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 9: RPC security configuration, auth, and authorization verified intact';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;
END $$;

ROLLBACK;
