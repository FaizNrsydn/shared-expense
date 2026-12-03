-- supabase/tests/net_balance_rpc.sql
-- Non-destructive verification suite for public.get_workspace_balance(p_space_id UUID).
-- Run in Supabase SQL Editor AFTER applying 0006_net_balance_rpc.sql.
-- Wrapped in BEGIN ... ROLLBACK so zero test rows persist in your database.

BEGIN;

DO $$
DECLARE
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_user_c UUID := gen_random_uuid();
  v_space_id UUID;
  v_cat_id UUID;
  v_exp_1 UUID;
  v_exp_2 UUID;
  v_exp_deleted UUID;
  v_exp_overflow_1 UUID;
  v_exp_overflow_2 UUID;
  v_row_count INTEGER;
  v_ord1_ok INTEGER;
  v_ord2_ok INTEGER;
  v_owner_rec RECORD;
  v_member_rec RECORD;
  v_partner_owner_rec RECORD;
  v_partner_member_rec RECORD;
BEGIN
  -- 1. Create isolated synthetic users (triggers public.handle_new_user -> public.profiles)
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    (v_user_a, 'authenticated', 'authenticated', 'netbal-a@example.local', '{"display_name":"User A Owner"}'::jsonb),
    (v_user_b, 'authenticated', 'authenticated', 'netbal-b@example.local', '{"display_name":"User B Member"}'::jsonb),
    (v_user_c, 'authenticated', 'authenticated', 'netbal-c@example.local', '{"display_name":"User C Outsider"}'::jsonb);

  -- Create workspace as User A and add User B as second member
  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Test Net Balance Space', 'IDR', v_user_a)
  RETURNING id INTO v_space_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_space_id, v_user_a, 'owner', now() - interval '2 minutes'),
    (v_space_id, v_user_b, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_id, 'Test Food', 'utensils', true)
  RETURNING id INTO v_cat_id;

  -- ============================================================================
  -- Test 5: Empty workspace returns two zero-balance rows (owner first, member second)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    SELECT COUNT(*),
           COUNT(*) FILTER (WHERE t.ord = 1 AND t.role = 'owner' AND t.user_id = v_user_a),
           COUNT(*) FILTER (WHERE t.ord = 2 AND t.role = 'member' AND t.user_id = v_user_b)
      INTO v_row_count, v_ord1_ok, v_ord2_ok
      FROM public.get_workspace_balance(v_space_id) WITH ORDINALITY AS t(
        user_id,
        display_name,
        role,
        total_paid,
        total_shares,
        settlements_sent,
        settlements_received,
        net_balance,
        balance_status,
        ord
      );

    IF v_row_count <> 2 OR v_ord1_ok <> 1 OR v_ord2_ok <> 1 THEN
      RAISE EXCEPTION 'FAIL Test 5: expected ordered 2 rows (1: owner, 2: member), got count=%, ord1=%, ord2=%', v_row_count, v_ord1_ok, v_ord2_ok;
    END IF;

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    IF v_owner_rec.user_id IS DISTINCT FROM v_user_a
       OR v_owner_rec.role IS DISTINCT FROM 'owner'
       OR v_owner_rec.total_paid IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.total_shares IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.settlements_sent IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.settlements_received IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.net_balance IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.balance_status IS DISTINCT FROM 'settled' THEN
      RAISE EXCEPTION 'FAIL Test 5: unexpected owner zero row %', v_owner_rec;
    END IF;

    IF v_member_rec.user_id IS DISTINCT FROM v_user_b
       OR v_member_rec.role IS DISTINCT FROM 'member'
       OR v_member_rec.total_paid IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.total_shares IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.settlements_sent IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.settlements_received IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.net_balance IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.balance_status IS DISTINCT FROM 'settled' THEN
      RAISE EXCEPTION 'FAIL Test 5: unexpected member zero row %', v_member_rec;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 5: Empty workspace returned 2 zero-balance rows (owner first)';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Seed active + soft-deleted expenses and active + reversed settlements
  -- ============================================================================
  -- Active Expense 1: A pays 100.000, split 50.000 / 50.000
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Makan', 100000, DATE '2026-12-01', v_cat_id,
    v_user_a, 'equal', v_user_a, v_user_a
  )
  RETURNING id INTO v_exp_1;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES
    (v_exp_1, v_user_a, 50000),
    (v_exp_1, v_user_b, 50000);

  -- Active Expense 2: B pays 40.000, split 20.000 / 20.000
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Kopi', 40000, DATE '2026-12-02', v_cat_id,
    v_user_b, 'equal', v_user_b, v_user_b
  )
  RETURNING id INTO v_exp_2;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES
    (v_exp_2, v_user_a, 20000),
    (v_exp_2, v_user_b, 20000);

  -- Soft-deleted Expense 3: A pays 500.000 -> MUST BE EXCLUDED (Test 6)
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by, deleted_at
  )
  VALUES (
    v_space_id, 'Deleted Expense', 500000, DATE '2026-12-02', v_cat_id,
    v_user_a, 'equal', v_user_a, v_user_a, now()
  )
  RETURNING id INTO v_exp_deleted;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES
    (v_exp_deleted, v_user_a, 250000),
    (v_exp_deleted, v_user_b, 250000);

  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- Active Settlement: B -> A 10.000 (Test 8)
  -- Reversed Settlement: B -> A 20.000 -> MUST BE EXCLUDED (Test 7)
  INSERT INTO public.settlements (
    space_id, from_user_id, to_user_id, amount, settled_at, status,
    client_request_id, created_by, reversed_at, reversed_by, reversal_reason
  )
  VALUES
    (v_space_id, v_user_b, v_user_a, 10000, now(), 'active', gen_random_uuid(), v_user_b, NULL, NULL, NULL),
    (v_space_id, v_user_b, v_user_a, 20000, now(), 'reversed', gen_random_uuid(), v_user_b, now(), v_user_b, 'Salah nominal');

  -- ============================================================================
  -- Test 1, 6, 7, 8, 9: Member A reads accurate aggregates & invariant = 0
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    SELECT COUNT(*),
           COUNT(*) FILTER (WHERE t.ord = 1 AND t.role = 'owner' AND t.user_id = v_user_a),
           COUNT(*) FILTER (WHERE t.ord = 2 AND t.role = 'member' AND t.user_id = v_user_b)
      INTO v_row_count, v_ord1_ok, v_ord2_ok
      FROM public.get_workspace_balance(v_space_id) WITH ORDINALITY AS t(
        user_id,
        display_name,
        role,
        total_paid,
        total_shares,
        settlements_sent,
        settlements_received,
        net_balance,
        balance_status,
        ord
      );

    IF v_row_count <> 2 OR v_ord1_ok <> 1 OR v_ord2_ok <> 1 THEN
      RAISE EXCEPTION 'FAIL Test 1: expected ordered 2 rows (1: owner, 2: member), got count=%, ord1=%, ord2=%', v_row_count, v_ord1_ok, v_ord2_ok;
    END IF;

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    RESET ROLE;

    IF v_owner_rec.user_id <> v_user_a
       OR v_owner_rec.total_paid <> 100000
       OR v_owner_rec.total_shares <> 70000
       OR v_owner_rec.settlements_sent <> 0
       OR v_owner_rec.settlements_received <> 10000
       OR v_owner_rec.net_balance <> 20000
       OR v_owner_rec.balance_status <> 'creditor' THEN
      RAISE EXCEPTION 'FAIL Tests 1/6/7/8 (Owner A): got %', v_owner_rec;
    END IF;

    IF v_member_rec.user_id <> v_user_b
       OR v_member_rec.total_paid <> 40000
       OR v_member_rec.total_shares <> 70000
       OR v_member_rec.settlements_sent <> 10000
       OR v_member_rec.settlements_received <> 0
       OR v_member_rec.net_balance <> -20000
       OR v_member_rec.balance_status <> 'debtor' THEN
      RAISE EXCEPTION 'FAIL Tests 1/6/7/8 (Member B): got %', v_member_rec;
    END IF;

    IF (v_owner_rec.net_balance + v_member_rec.net_balance) <> 0 THEN
      RAISE EXCEPTION 'FAIL Test 9: invariant violated (% + % <> 0)', v_owner_rec.net_balance, v_member_rec.net_balance;
    END IF;

    RAISE NOTICE 'PASS Tests 1, 6, 7, 8, 9: Member A read verified, soft-delete/reversed excluded, invariant = 0';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 2: Member B reads identical balance rows
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    SELECT COUNT(*),
           COUNT(*) FILTER (WHERE t.ord = 1 AND t.role = 'owner' AND t.user_id = v_user_a),
           COUNT(*) FILTER (WHERE t.ord = 2 AND t.role = 'member' AND t.user_id = v_user_b)
      INTO v_row_count, v_ord1_ok, v_ord2_ok
      FROM public.get_workspace_balance(v_space_id) WITH ORDINALITY AS t(
        user_id,
        display_name,
        role,
        total_paid,
        total_shares,
        settlements_sent,
        settlements_received,
        net_balance,
        balance_status,
        ord
      );

    IF v_row_count <> 2 OR v_ord1_ok <> 1 OR v_ord2_ok <> 1 THEN
      RAISE EXCEPTION 'FAIL Test 2: expected ordered 2 rows (1: owner, 2: member), got count=%, ord1=%, ord2=%', v_row_count, v_ord1_ok, v_ord2_ok;
    END IF;

    SELECT * INTO STRICT v_partner_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_partner_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    RESET ROLE;

    IF v_partner_owner_rec.user_id IS DISTINCT FROM v_owner_rec.user_id
       OR v_partner_owner_rec.display_name IS DISTINCT FROM v_owner_rec.display_name
       OR v_partner_owner_rec.role IS DISTINCT FROM v_owner_rec.role
       OR v_partner_owner_rec.total_paid IS DISTINCT FROM v_owner_rec.total_paid
       OR v_partner_owner_rec.total_shares IS DISTINCT FROM v_owner_rec.total_shares
       OR v_partner_owner_rec.settlements_sent IS DISTINCT FROM v_owner_rec.settlements_sent
       OR v_partner_owner_rec.settlements_received IS DISTINCT FROM v_owner_rec.settlements_received
       OR v_partner_owner_rec.net_balance IS DISTINCT FROM v_owner_rec.net_balance
       OR v_partner_owner_rec.balance_status IS DISTINCT FROM v_owner_rec.balance_status
       OR v_partner_member_rec.user_id IS DISTINCT FROM v_member_rec.user_id
       OR v_partner_member_rec.display_name IS DISTINCT FROM v_member_rec.display_name
       OR v_partner_member_rec.role IS DISTINCT FROM v_member_rec.role
       OR v_partner_member_rec.total_paid IS DISTINCT FROM v_member_rec.total_paid
       OR v_partner_member_rec.total_shares IS DISTINCT FROM v_member_rec.total_shares
       OR v_partner_member_rec.settlements_sent IS DISTINCT FROM v_member_rec.settlements_sent
       OR v_partner_member_rec.settlements_received IS DISTINCT FROM v_member_rec.settlements_received
       OR v_partner_member_rec.net_balance IS DISTINCT FROM v_member_rec.net_balance
       OR v_partner_member_rec.balance_status IS DISTINCT FROM v_member_rec.balance_status THEN
      RAISE EXCEPTION 'FAIL Test 2: Member B received different balances from Member A';
    END IF;

    RAISE NOTICE 'PASS Test 2: Member B received identical balance rows';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 3: Non-member (authenticated User C) is rejected
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_c::text, true);
    SET LOCAL ROLE authenticated;

    PERFORM * FROM public.get_workspace_balance(v_space_id);
    RAISE EXCEPTION 'FAIL Test 3: Non-member should have been rejected';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF SQLERRM LIKE '%Access denied%' THEN
      RAISE NOTICE 'PASS Test 3: Non-member rejected (%)', SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;

  -- ============================================================================
  -- Test 4: anon role is rejected (REVOKE EXECUTE)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;

    PERFORM * FROM public.get_workspace_balance(v_space_id);
    RAISE EXCEPTION 'FAIL Test 4: anon should have been rejected';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RAISE NOTICE 'PASS Test 4: anon rejected (%)', SQLERRM;
  WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 10: Aggregation exceeding safe integer / BIGINT bounds raises explicit exception
  -- Uses two valid individual expenses (5,000,000,000,000,000 each <= 9007199254740991)
  -- whose aggregate (10,000,000,000,000,000) exceeds JS safe integer cap 9007199254740991.
  -- ============================================================================
  BEGIN
    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Overflow 1', 5000000000000000, DATE '2026-12-02', v_cat_id,
      v_user_a, 'equal', v_user_a, v_user_a
    )
    RETURNING id INTO v_exp_overflow_1;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES
      (v_exp_overflow_1, v_user_a, 2500000000000000),
      (v_exp_overflow_1, v_user_b, 2500000000000000);

    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Overflow 2', 5000000000000000, DATE '2026-12-02', v_cat_id,
      v_user_a, 'equal', v_user_a, v_user_a
    )
    RETURNING id INTO v_exp_overflow_2;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES
      (v_exp_overflow_2, v_user_a, 2500000000000000),
      (v_exp_overflow_2, v_user_b, 2500000000000000);

    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    PERFORM * FROM public.get_workspace_balance(v_space_id);
    RAISE EXCEPTION 'FAIL Test 10: BIGINT overflow should have raised an exception';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF SQLERRM LIKE '%exceeds BIGINT bounds%' THEN
      RAISE NOTICE 'PASS Test 10: BIGINT overflow rejected cleanly (%)', SQLERRM;
    ELSE
      RAISE;
    END IF;
  END;
END $$;

ROLLBACK;
