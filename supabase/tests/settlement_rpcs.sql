-- supabase/tests/settlement_rpcs.sql
-- Non-destructive verification suite for public.create_settlement & public.reverse_settlement.
-- Run in Supabase SQL Editor AFTER applying 0007_settlement_rpcs.sql.
-- Wrapped in BEGIN ... ROLLBACK so zero test rows persist in your database.

BEGIN;

DO $$
DECLARE
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_user_c UUID := gen_random_uuid();
  v_space_id UUID;
  v_cat_id UUID;
  v_exp_id UUID;
  v_req_partial UUID := gen_random_uuid();
  v_req_full UUID := gen_random_uuid();
  v_settled_at TIMESTAMPTZ := TIMESTAMPTZ '2026-12-02 10:00:00+07';
  v_settle_partial public.settlements%ROWTYPE;
  v_settle_replay public.settlements%ROWTYPE;
  v_settle_full public.settlements%ROWTYPE;
  v_settle_reversed public.settlements%ROWTYPE;
  v_owner_rec RECORD;
  v_member_rec RECORD;
  v_settlement_count INTEGER;
  v_pub_exists BOOLEAN;
  v_in_pub BOOLEAN;
BEGIN
  -- 1. Create isolated synthetic users (triggers public.handle_new_user -> public.profiles)
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES
    (v_user_a, 'authenticated', 'authenticated', 'settle-a@example.local', '{"display_name":"User A Owner"}'::jsonb),
    (v_user_b, 'authenticated', 'authenticated', 'settle-b@example.local', '{"display_name":"User B Member"}'::jsonb),
    (v_user_c, 'authenticated', 'authenticated', 'settle-c@example.local', '{"display_name":"User C Outsider"}'::jsonb);

  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES ('Test Settlement Space', 'IDR', v_user_a)
  RETURNING id INTO v_space_id;

  INSERT INTO public.space_members (space_id, user_id, role, joined_at)
  VALUES
    (v_space_id, v_user_a, 'owner', now() - interval '2 minutes'),
    (v_space_id, v_user_b, 'member', now() - interval '1 minute');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES (v_space_id, 'Test Food', 'utensils', true)
  RETURNING id INTO v_cat_id;

  -- Seed active expense: User A pays 100.000 equal (50.000 / 50.000) -> B owes A 50.000
  INSERT INTO public.expenses (
    space_id, title, total_amount, expense_date, category_id,
    paid_by_user_id, split_mode, created_by, updated_by
  )
  VALUES (
    v_space_id, 'Makan Bersama', 100000, DATE '2026-12-01', v_cat_id,
    v_user_a, 'equal', v_user_a, v_user_a
  )
  RETURNING id INTO v_exp_id;

  INSERT INTO public.expense_shares (expense_id, user_id, share_amount)
  VALUES
    (v_exp_id, v_user_a, 50000),
    (v_exp_id, v_user_b, 50000);

  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  -- ============================================================================
  -- Test 1: Partial settlement as debtor (User B -> User A, Rp20.000)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    SELECT *
      INTO STRICT v_settle_partial
      FROM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        20000,
        v_req_partial,
        v_settled_at,
        'Cicilan pertama'
      );

    IF v_settle_partial.status IS DISTINCT FROM 'active'
       OR v_settle_partial.created_by IS DISTINCT FROM v_user_b
       OR v_settle_partial.amount IS DISTINCT FROM 20000::BIGINT
       OR v_settle_partial.from_user_id IS DISTINCT FROM v_user_b
       OR v_settle_partial.to_user_id IS DISTINCT FROM v_user_a THEN
      RAISE EXCEPTION 'FAIL Test 1: unexpected settlement record %', v_settle_partial;
    END IF;

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    IF v_owner_rec.net_balance IS DISTINCT FROM 30000::BIGINT
       OR v_owner_rec.settlements_received IS DISTINCT FROM 20000::BIGINT
       OR v_member_rec.net_balance IS DISTINCT FROM -30000::BIGINT
       OR v_member_rec.settlements_sent IS DISTINCT FROM 20000::BIGINT
       OR (v_owner_rec.net_balance + v_member_rec.net_balance) <> 0 THEN
      RAISE EXCEPTION 'FAIL Test 1: unexpected balance after partial settlement (owner=%, member=%)', v_owner_rec.net_balance, v_member_rec.net_balance;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 1: Partial settlement created with created_by=auth.uid() and Net Balance updated';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 2: Strict idempotency on client_request_id
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    -- Replay with identical payload -> must return same settlement ID
    SELECT *
      INTO STRICT v_settle_replay
      FROM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        20000,
        v_req_partial,
        v_settled_at,
        '  Cicilan pertama  '
      );

    SELECT COUNT(*)
      INTO v_settlement_count
      FROM public.settlements s
     WHERE s.space_id = v_space_id;

    IF v_settle_replay.id IS DISTINCT FROM v_settle_partial.id OR v_settlement_count <> 1 THEN
      RAISE EXCEPTION 'FAIL Test 2a: identical idempotency replay did not return original record (replay=%, orig=%, count=%)', v_settle_replay.id, v_settle_partial.id, v_settlement_count;
    END IF;

    -- Replay with different amount -> must be rejected
    BEGIN
      PERFORM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        25000,
        v_req_partial,
        v_settled_at,
        'Cicilan pertama'
      );
      RAISE EXCEPTION 'FAIL Test 2b: conflicting amount on same client_request_id should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Idempotency conflict%' THEN
        RAISE;
      END IF;
    END;

    -- Replay with different note -> must be rejected
    BEGIN
      PERFORM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        20000,
        v_req_partial,
        v_settled_at,
        'Catatan berbeda'
      );
      RAISE EXCEPTION 'FAIL Test 2c: conflicting note on same client_request_id should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Idempotency conflict%' THEN
        RAISE;
      END IF;
    END;

    -- Replay with different settled_at -> must be rejected
    BEGIN
      PERFORM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        20000,
        v_req_partial,
        v_settled_at + interval '1 hour',
        'Cicilan pertama'
      );
      RAISE EXCEPTION 'FAIL Test 2d: conflicting settled_at on same client_request_id should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Idempotency conflict%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 2: Strict idempotency enforced for identical and conflicting replays';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 3: Validation guards (overpayment, wrong direction, self, non-positive)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    -- Overpayment: remaining debt is 30.000, try 30.001
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, 30001, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 3a: overpayment should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%exceeds current remaining debt%' THEN
        RAISE;
      END IF;
    END;

    -- Wrong direction: creditor User A -> debtor User B
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_a, v_user_b, 10000, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 3b: creditor as sender should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%sender must currently owe%' THEN
        RAISE;
      END IF;
    END;

    -- Self-settlement
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_b, 10000, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 3c: self-settlement should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%must be distinct%' THEN
        RAISE;
      END IF;
    END;

    -- Non-positive amount
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, 0, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 3d: zero amount should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%greater than zero%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 3: Overpayment, wrong direction, self-settlement, and zero amount rejected';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 4: Full settlement settles workspace & blocks further settlements
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    SELECT *
      INTO STRICT v_settle_full
      FROM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        30000,
        v_req_full,
        v_settled_at + interval '1 day',
        'Pelunasan sisa'
      );

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    IF v_owner_rec.net_balance IS DISTINCT FROM 0::BIGINT
       OR v_owner_rec.balance_status IS DISTINCT FROM 'settled'
       OR v_member_rec.net_balance IS DISTINCT FROM 0::BIGINT
       OR v_member_rec.balance_status IS DISTINCT FROM 'settled' THEN
      RAISE EXCEPTION 'FAIL Test 4a: workspace should be settled after full payment (owner=%, member=%)', v_owner_rec.net_balance, v_member_rec.net_balance;
    END IF;

    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, 1000, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 4b: settled workspace must reject new settlement';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%already settled%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 4: Full settlement reached 0 and settled workspace rejects additional settlement';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 5: Reversal (reason required, reversed_by=auth.uid(), double reversal blocked)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    SET LOCAL ROLE authenticated;

    -- Whitespace-only reasons (spaces, tab, newline/CR, combined) rejected
    BEGIN
      PERFORM public.reverse_settlement(v_settle_full.id, '   ');
      RAISE EXCEPTION 'FAIL Test 5a-1: spaces-only reversal reason should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Reversal reason%' THEN
        RAISE;
      END IF;
    END;

    BEGIN
      PERFORM public.reverse_settlement(v_settle_full.id, E'\t\t');
      RAISE EXCEPTION 'FAIL Test 5a-2: tab-only reversal reason should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Reversal reason%' THEN
        RAISE;
      END IF;
    END;

    BEGIN
      PERFORM public.reverse_settlement(v_settle_full.id, E'\n\r\n');
      RAISE EXCEPTION 'FAIL Test 5a-3: newline-only reversal reason should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Reversal reason%' THEN
        RAISE;
      END IF;
    END;

    BEGIN
      PERFORM public.reverse_settlement(v_settle_full.id, E' \t\n\r ');
      RAISE EXCEPTION 'FAIL Test 5a-4: combined whitespace reversal reason should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Reversal reason%' THEN
        RAISE;
      END IF;
    END;

    -- Valid reversal by User A (verifying leading/trailing whitespace is trimmed cleanly)
    SELECT *
      INTO STRICT v_settle_reversed
      FROM public.reverse_settlement(v_settle_full.id, E' \tSalah nominal transfer\n ');

    IF v_settle_reversed.status IS DISTINCT FROM 'reversed'
       OR v_settle_reversed.reversed_by IS DISTINCT FROM v_user_a
       OR v_settle_reversed.reversed_at IS NULL
       OR v_settle_reversed.reversal_reason IS DISTINCT FROM 'Salah nominal transfer' THEN
      RAISE EXCEPTION 'FAIL Test 5b: unexpected reversed row %', v_settle_reversed;
    END IF;

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    IF v_owner_rec.net_balance IS DISTINCT FROM 30000::BIGINT
       OR v_member_rec.net_balance IS DISTINCT FROM -30000::BIGINT THEN
      RAISE EXCEPTION 'FAIL Test 5c: balance should revert to +-30000 after reversal (owner=%, member=%)', v_owner_rec.net_balance, v_member_rec.net_balance;
    END IF;

    -- Double reversal rejected
    BEGIN
      PERFORM public.reverse_settlement(v_settle_full.id, 'Coba reverse ulang');
      RAISE EXCEPTION 'FAIL Test 5d: double reversal must fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%already been reversed%' THEN
        RAISE;
      END IF;
    END;

    -- Test 5e: Idempotency retry after settlement was reversed (must return old reversed row without creating a new row)
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
    SET LOCAL ROLE authenticated;

    SELECT *
      INTO STRICT v_settle_replay
      FROM public.create_settlement(
        v_space_id,
        v_user_b,
        v_user_a,
        30000,
        v_req_full,
        v_settled_at + interval '1 day',
        'Pelunasan sisa'
      );

    SELECT COUNT(*)
      INTO v_settlement_count
      FROM public.settlements s
     WHERE s.space_id = v_space_id;

    SELECT * INTO STRICT v_owner_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'owner';
    SELECT * INTO STRICT v_member_rec FROM public.get_workspace_balance(v_space_id) WHERE role = 'member';

    IF v_settle_replay.id IS DISTINCT FROM v_settle_full.id
       OR v_settle_replay.status IS DISTINCT FROM 'reversed'
       OR v_settlement_count <> 2
       OR v_owner_rec.net_balance IS DISTINCT FROM 30000::BIGINT
       OR v_member_rec.net_balance IS DISTINCT FROM -30000::BIGINT THEN
      RAISE EXCEPTION 'FAIL Test 5e: post-reversal idempotency replay failed (id=%, status=%, count=%, owner=%, member=%)',
        v_settle_replay.id, v_settle_replay.status, v_settlement_count, v_owner_rec.net_balance, v_member_rec.net_balance;
    END IF;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 5: Reversal whitespace validation, double reversal guard, and post-reversal idempotency verified';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 6: Access control (non-member & anon rejected)
  -- ============================================================================
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_user_c::text, true);
    SET LOCAL ROLE authenticated;

    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, 5000, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 6a: non-member create_settlement should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Access denied%' THEN
        RAISE;
      END IF;
    END;

    BEGIN
      PERFORM public.reverse_settlement(v_settle_partial.id, 'Unauthorized test');
      RAISE EXCEPTION 'FAIL Test 6b: non-member reverse_settlement should fail';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Access denied%' THEN
        RAISE;
      END IF;
    END;

    RESET ROLE;

    SET LOCAL ROLE anon;
    BEGIN
      PERFORM public.create_settlement(
        v_space_id, v_user_b, v_user_a, 5000, gen_random_uuid()
      );
      RAISE EXCEPTION 'FAIL Test 6c: anon create_settlement should fail';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;

    BEGIN
      PERFORM public.reverse_settlement(v_settle_partial.id, 'Anon test');
      RAISE EXCEPTION 'FAIL Test 6d: anon reverse_settlement should fail';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;

    RESET ROLE;
    RAISE NOTICE 'PASS Test 6: Non-member and anon calls rejected';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RAISE;
  END;

  -- ============================================================================
  -- Test 7: Verify supabase_realtime publication exists and includes public.settlements
  -- ============================================================================
  SELECT EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) INTO v_pub_exists;

  IF NOT v_pub_exists THEN
    RAISE EXCEPTION 'FAIL Test 7: required supabase_realtime publication does not exist';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'settlements'
  ) INTO v_in_pub;

  IF NOT v_in_pub THEN
    RAISE EXCEPTION 'FAIL Test 7: public.settlements is missing from supabase_realtime publication';
  END IF;

  RAISE NOTICE 'PASS Test 7: supabase_realtime publication exists and includes public.settlements';
END $$;

ROLLBACK;
