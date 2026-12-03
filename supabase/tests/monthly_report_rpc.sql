-- supabase/tests/monthly_report_rpc.sql
-- Non-destructive verification suite for public.get_monthly_report(UUID, INTEGER, INTEGER, INTEGER).
-- Run in Supabase SQL Editor AFTER applying 0008_monthly_report_rpc.sql.
-- Wrapped in BEGIN ... ROLLBACK so zero test rows persist in your database.

BEGIN;

DO $$
DECLARE
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_user_c UUID := gen_random_uuid();
  v_other_u1 UUID := gen_random_uuid();
  v_other_u2 UUID := gen_random_uuid();
  v_space_id UUID;
  v_other_space_id UUID;
  v_cat_food UUID;
  v_cat_bills UUID;
  v_other_cat UUID;
  v_exp_id UUID;
  v_settle_jan_wib_id UUID;
  v_settle_same_month_id UUID;
  v_settle_cross_month_id UUID;
  v_report JSONB;
  v_cat_sum BIGINT;
  v_member_paid_sum BIGINT;
  v_item JSONB;
BEGIN
  -- 1. Create isolated synthetic users (triggers public.handle_new_user -> public.profiles)
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    (v_user_a, 'authenticated', 'authenticated', 'report-a@example.local', '{"display_name":"User A Owner"}'::jsonb),
    (v_user_b, 'authenticated', 'authenticated', 'report-b@example.local', '{"display_name":"User B Member"}'::jsonb),
    (v_user_c, 'authenticated', 'authenticated', 'report-c@example.local', '{"display_name":"User C Outsider"}'::jsonb),
    (v_other_u1, 'authenticated', 'authenticated', 'report-o1@example.local', '{"display_name":"Other 1"}'::jsonb),
    (v_other_u2, 'authenticated', 'authenticated', 'report-o2@example.local', '{"display_name":"Other 2"}'::jsonb);

  -- Primary workspace
  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Test Monthly Report Space', 'IDR', v_user_a)
  RETURNING id INTO v_space_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_space_id, v_user_a, 'owner', now() - interval '2 minutes'),
    (v_space_id, v_user_b, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_id, 'Food & Drinks', 'utensils', true)
  RETURNING id INTO v_cat_food;

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_id, 'Bills', 'receipt', true)
  RETURNING id INTO v_cat_bills;

  -- Foreign workspace & category (for workspace category isolation test)
  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Other Space', 'IDR', v_other_u1)
  RETURNING id INTO v_other_space_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_other_space_id, v_other_u1, 'owner', now() - interval '2 minutes'),
    (v_other_space_id, v_other_u2, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_other_space_id, 'Foreign Category', 'tag', true)
  RETURNING id INTO v_other_cat;

  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_other_space_id, 'Foreign Expense', 999000, DATE '2026-01-10', v_other_cat,
    v_other_u1, 'equal', v_other_u1, v_other_u1
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES (v_exp_id, v_other_u1, 499500), (v_exp_id, v_other_u2, 499500);

  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- ============================================================================
  -- Test 1: Empty workspace returns zeroed report & 6-month trend
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    v_report := public.get_monthly_report(v_space_id, 2026, 1, 6);

    IF (v_report #>> '{overview,total_expense}')::BIGINT <> 0
       OR (v_report #>> '{overview,transaction_count}')::INTEGER <> 0
       OR jsonb_array_length(v_report -> 'categories') <> 0
       OR jsonb_array_length(v_report -> 'members') <> 2
       OR jsonb_array_length(v_report -> 'trend') <> 6
       OR (v_report -> 'trend' -> 0 ->> 'year_month') IS DISTINCT FROM '2025-08'
       OR (v_report -> 'trend' -> 5 ->> 'year_month') IS DISTINCT FROM '2026-01'
       OR jsonb_array_length(v_report -> 'settlements') <> 0 THEN
      RAISE EXCEPTION 'FAIL Test 1: unexpected empty report %', v_report;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 1: Empty workspace report verified (ignoring foreign workspace data)';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Seed multi-month expenses (2025-12, 2026-01) + soft-deleted + event-based settlements
  -- ============================================================================
  -- 2025-12 Expense (previous month relative to 2026-01): User A pays 120.000
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Listrik Des', 120000, DATE '2025-12-31', v_cat_bills,
    v_user_a, 'equal', v_user_a, v_user_a
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES (v_exp_id, v_user_a, 60000), (v_exp_id, v_user_b, 60000);

  -- 2026-01 Expense 1: User A pays 100.000 (Food)
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Makan Jan', 100000, DATE '2026-01-01', v_cat_food,
    v_user_a, 'equal', v_user_a, v_user_a
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES (v_exp_id, v_user_a, 50000), (v_exp_id, v_user_b, 50000);

  -- 2026-01 Expense 2: User B pays 80.000 (Bills)
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Internet Jan', 80000, DATE '2026-01-15', v_cat_bills,
    v_user_b, 'custom', v_user_b, v_user_b
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES (v_exp_id, v_user_a, 30000), (v_exp_id, v_user_b, 50000);

  -- 2026-01 Soft-deleted Expense (must be ignored completely)
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by, deleted_at
  )
  VALUES (
    v_space_id, 'Dihapus Jan', 500000, DATE '2026-01-20', v_cat_food,
    v_user_a, 'equal', v_user_a, v_user_a, now()
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES (v_exp_id, v_user_a, 250000), (v_exp_id, v_user_b, 250000);

  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- Settlement A: active in 2026-01 WIB early morning (2025-12-31 17:30 UTC = 2026-01-01 00:30+07)
  INSERT INTO public.settlements (
    space_id, from_user_id, to_user_id, amount, settled_at,
    note, status, client_request_id, created_by
  )
  VALUES (
    v_space_id, v_user_b, v_user_a, 15000, TIMESTAMPTZ '2026-01-01 00:30:00+07',
    'Transfer awal tahun WIB', 'active', gen_random_uuid(), v_user_b
  )
  RETURNING id INTO v_settle_jan_wib_id;

  -- Settlement B: settled AND reversed in SAME month (2026-01)
  INSERT INTO public.settlements (
    space_id, from_user_id, to_user_id, amount, settled_at,
    note, status, client_request_id, created_by,
    reversed_at, reversed_by, reversal_reason
  )
  VALUES (
    v_space_id, v_user_b, v_user_a, 25000, TIMESTAMPTZ '2026-01-10 12:00:00+07',
    'Salah transfer Jan', 'reversed', gen_random_uuid(), v_user_b,
    TIMESTAMPTZ '2026-01-20 13:00:00+07', v_user_a, 'Salah nominal Jan'
  )
  RETURNING id INTO v_settle_same_month_id;

  -- Settlement C: settled in Jan (2026-01-15), reversed in Feb WIB boundary (2026-02-01 00:15+07 = 2026-01-31 17:15 UTC)
  INSERT INTO public.settlements (
    space_id, from_user_id, to_user_id, amount, settled_at,
    note, status, client_request_id, created_by,
    reversed_at, reversed_by, reversal_reason
  )
  VALUES (
    v_space_id, v_user_b, v_user_a, 40000, TIMESTAMPTZ '2026-01-15 10:00:00+07',
    'Cicilan Jan batal Feb', 'reversed', gen_random_uuid(), v_user_b,
    TIMESTAMPTZ '2026-02-01 00:15:00+07', v_user_a, 'Reversal awal Februari WIB'
  )
  RETURNING id INTO v_settle_cross_month_id;

  -- ============================================================================
  -- Test 2: Overview, Categories, Members, Invariants, and Event-Based Settlements (2026-01 vs 2026-02 vs 2025-12)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    v_report := public.get_monthly_report(v_space_id, 2026, 1, 12);

    IF (v_report #>> '{overview,total_expense}')::BIGINT <> 180000
       OR (v_report #>> '{overview,transaction_count}')::INTEGER <> 2
       OR (v_report #>> '{overview,previous_total_expense}')::BIGINT <> 120000
       OR (v_report #>> '{overview,amount_change}')::BIGINT <> 60000 THEN
      RAISE EXCEPTION 'FAIL Test 2a: unexpected overview (settlements leaked or wrong month) %', v_report -> 'overview';
    END IF;

    -- Category sum & Member paid sum invariants = overview total_expense (180.000)
    SELECT COALESCE(SUM((elem ->> 'total_amount')::BIGINT), 0)
      INTO v_cat_sum
      FROM jsonb_array_elements(v_report -> 'categories') AS elem;

    SELECT COALESCE(SUM((elem ->> 'total_paid')::BIGINT), 0)
      INTO v_member_paid_sum
      FROM jsonb_array_elements(v_report -> 'members') AS elem;

    IF v_cat_sum <> 180000 OR v_member_paid_sum <> 180000 THEN
      RAISE EXCEPTION 'FAIL Test 2b: invariant mismatch cat_sum=%, member_paid_sum=%', v_cat_sum, v_member_paid_sum;
    END IF;

    -- January 2026 event-based settlement assertions:
    -- * Settlement A (15.000 active) + Settlement C (40.000 active as of Jan 31!) => active_total = 55.000, active_count = 2
    -- * Settlement B (25.000 reversed on Jan 20) => reversed_total = 25.000, reversed_count = 1
    -- * Period-end cumulative active as of Jan 31 => 55.000 (count = 2)
    IF (v_report #>> '{settlement_summary,active_total}')::BIGINT <> 55000
       OR (v_report #>> '{settlement_summary,active_count}')::INTEGER <> 2
       OR (v_report #>> '{settlement_summary,reversed_total}')::BIGINT <> 25000
       OR (v_report #>> '{settlement_summary,reversed_count}')::INTEGER <> 1
       OR (v_report #>> '{settlement_summary,period_end_active_total}')::BIGINT <> 55000
       OR (v_report #>> '{settlement_summary,period_end_active_count}')::INTEGER <> 2
       OR jsonb_array_length(v_report -> 'settlements') <> 3 THEN
      RAISE EXCEPTION 'FAIL Test 2c: unexpected Jan 2026 event-based settlement summary %', v_report -> 'settlement_summary';
    END IF;

    -- Verify Settlement C in Jan 2026 shows effective status = 'active' and null reversal fields
    SELECT elem
      INTO STRICT v_item
      FROM jsonb_array_elements(v_report -> 'settlements') AS elem
     WHERE (elem ->> 'id')::UUID = v_settle_cross_month_id;

    IF (v_item ->> 'status') IS DISTINCT FROM 'active'
       OR (v_item ->> 'reversed_at') IS NOT NULL
       OR (v_item ->> 'reversal_reason') IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL Test 2d: Jan 2026 should see cross-month settlement as active on Jan 31, got %', v_item;
    END IF;

    -- February 2026 report:
    -- * Expenses unaffected (0)
    -- * Settlement C reversal event (2026-02-01 00:15+07) MUST appear in Feb as 'reversed' (40.000)
    -- * Period-end cumulative active as of Feb 28 MUST drop from 55.000 to 15.000 (Settlement A only)
    v_report := public.get_monthly_report(v_space_id, 2026, 2, 6);

    IF (v_report #>> '{overview,total_expense}')::BIGINT <> 0
       OR (v_report #>> '{settlement_summary,active_total}')::BIGINT <> 0
       OR (v_report #>> '{settlement_summary,active_count}')::INTEGER <> 0
       OR (v_report #>> '{settlement_summary,reversed_total}')::BIGINT <> 40000
       OR (v_report #>> '{settlement_summary,reversed_count}')::INTEGER <> 1
       OR (v_report #>> '{settlement_summary,period_end_active_total}')::BIGINT <> 15000
       OR (v_report #>> '{settlement_summary,period_end_active_count}')::INTEGER <> 1
       OR jsonb_array_length(v_report -> 'settlements') <> 1 THEN
      RAISE EXCEPTION 'FAIL Test 2e: unexpected Feb 2026 event-based settlement report %', v_report -> 'settlement_summary';
    END IF;

    SELECT elem
      INTO STRICT v_item
      FROM jsonb_array_elements(v_report -> 'settlements') AS elem
     WHERE (elem ->> 'id')::UUID = v_settle_cross_month_id;

    IF (v_item ->> 'status') IS DISTINCT FROM 'reversed'
       OR (v_item ->> 'reversal_reason') IS DISTINCT FROM 'Reversal awal Februari WIB' THEN
      RAISE EXCEPTION 'FAIL Test 2f: Feb 2026 should show reversal event for cross-month settlement, got %', v_item;
    END IF;

    -- December 2025 report must NOT include Jan 1 00:30+07 WIB settlement
    v_report := public.get_monthly_report(v_space_id, 2025, 12, 6);
    IF (v_report #>> '{settlement_summary,active_count}')::INTEGER <> 0
       OR (v_report #>> '{settlement_summary,period_end_active_count}')::INTEGER <> 0
       OR jsonb_array_length(v_report -> 'settlements') <> 0 THEN
      RAISE EXCEPTION 'FAIL Test 2g: 2025-12 leaked Asia/Jakarta 2026-01 settlement %', v_report -> 'settlements';
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 2: Event-based settlements, same/cross-month reversals, period-end active state, and WIB boundaries verified';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 3: Workspace Category Isolation guard (direct foreign category link rejected)
  -- ============================================================================
  BEGIN
    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Cross Cat', 50000, DATE '2026-04-05', v_other_cat,
      v_user_a, 'equal', v_user_a, v_user_a
    )
    RETURNING id INTO v_exp_id;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES (v_exp_id, v_user_a, 25000), (v_exp_id, v_user_b, 25000);

    -- Flush 0005 deferred integrity trigger as superuser: confirms 0005 checks shares/members only
    -- and does not block direct cross-workspace category_id; 0008 RPC guard rejects it below.
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 4, 6);
      RAISE EXCEPTION 'FAIL Test 3: foreign category must not enter aggregation';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%category breakdown invariant violated%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    DELETE FROM public.expenses WHERE id = v_exp_id;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
    RAISE NOTICE 'PASS Test 3: Workspace category isolation enforced strictly';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 4: Access control (non-member & anon rejected) & invalid period validation
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_c::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 1, 6);
      RAISE EXCEPTION 'FAIL Test 4a: outsider must be denied';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Access denied%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 13, 6);
      RAISE EXCEPTION 'FAIL Test 4b: invalid month 13 must fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Report month%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;

    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;
    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 1, 6);
      RAISE EXCEPTION 'FAIL Test 4c: anon must be denied';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 4: Non-member, invalid period, and anon calls rejected';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 5: Safe integer / BIGINT aggregation overflow protection in monthly report
  -- Uses two valid individual expenses (5,000,000,000,000,000 each <= 9007199254740991)
  -- in 2026-06 whose aggregate (10,000,000,000,000,000) exceeds JS safe integer cap 9007199254740991.
  -- ============================================================================
  BEGIN
    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Huge 1', 5000000000000000, DATE '2026-06-01', v_cat_food,
      v_user_a, 'equal', v_user_a, v_user_a
    )
    RETURNING id INTO v_exp_id;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES (v_exp_id, v_user_a, 2500000000000000), (v_exp_id, v_user_b, 2500000000000000);

    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    INSERT INTO public.expenses (
      space_id, title, total_amount, expense_date, category_id,
      paid_by_user_id, split_mode, created_by, updated_by
    )
    VALUES (
      v_space_id, 'Huge 2', 5000000000000000, DATE '2026-06-02', v_cat_food,
      v_user_b, 'equal', v_user_b, v_user_b
    )
    RETURNING id INTO v_exp_id;

    INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
    VALUES (v_exp_id, v_user_a, 2500000000000000), (v_exp_id, v_user_b, 2500000000000000);

    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.get_monthly_report(v_space_id, 2026, 6, 6);
      RAISE EXCEPTION 'FAIL Test 5: BIGINT overflow should fail cleanly';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%exceeds BIGINT bounds%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 5: BIGINT overflow rejected cleanly in monthly report';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;
END $$;

ROLLBACK;
