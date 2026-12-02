-- 0001_initial_schema.sql
-- Shared Expense MVP: pgcrypto verification, core tables, indexes, and integrity triggers

CREATE SCHEMA IF NOT EXISTS extensions;

DO $$
DECLARE
  v_schema TEXT;
BEGIN
  SELECT n.nspname
    INTO v_schema
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
   WHERE e.extname = 'pgcrypto';

  IF v_schema IS NULL THEN
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    v_schema := 'extensions';
  ELSIF v_schema <> 'extensions' THEN
    EXECUTE 'ALTER EXTENSION pgcrypto SET SCHEMA extensions';
    SELECT n.nspname
      INTO v_schema
      FROM pg_extension e
      JOIN pg_namespace n ON n.oid = e.extnamespace
     WHERE e.extname = 'pgcrypto';
  END IF;

  IF v_schema <> 'extensions'
     OR to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL
     OR to_regprocedure('extensions.digest(bytea,text)') IS NULL THEN
    RAISE EXCEPTION 'pgcrypto verification failed: actual schema = %', COALESCE(v_schema, 'none');
  END IF;
END $$;

-- 1. profiles
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name VARCHAR(100) NOT NULL CHECK (length(btrim(display_name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. shared_spaces
CREATE TABLE public.shared_spaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL CHECK (length(btrim(name)) > 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. space_members (MVP: 1 active workspace per user, max 2 active members per space)
CREATE TABLE public.space_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.shared_spaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role VARCHAR(16) NOT NULL CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_space_members_space_user UNIQUE (space_id, user_id),
  CONSTRAINT uq_space_members_single_workspace_per_user UNIQUE (user_id)
);

CREATE INDEX idx_space_members_space_joined
  ON public.space_members (space_id, joined_at ASC, user_id ASC);

-- 4. space_invitations
CREATE TABLE public.space_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.shared_spaces(id) ON DELETE CASCADE,
  invited_email VARCHAR(255) NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ NULL,
  accepted_by UUID NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_space_invitations_space_created
  ON public.space_invitations (space_id, created_at DESC);

-- 5. categories
CREATE TABLE public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.shared_spaces(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL CHECK (length(btrim(name)) > 0),
  icon VARCHAR(50) NOT NULL DEFAULT 'tag',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_categories_space_lower_name
  ON public.categories (space_id, lower(name));

CREATE INDEX idx_categories_space_active
  ON public.categories (space_id, is_active);

-- 6. expenses
CREATE TABLE public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.shared_spaces(id) ON DELETE CASCADE,
  title VARCHAR(150) NOT NULL CHECK (length(btrim(title)) > 0),
  total_amount BIGINT NOT NULL CHECK (total_amount > 0),
  expense_date DATE NOT NULL,
  category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  paid_by_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  split_mode VARCHAR(16) NOT NULL CHECK (split_mode IN ('equal', 'custom')),
  note TEXT NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_expenses_space_active_date
  ON public.expenses (space_id, expense_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

-- 7. expense_shares
CREATE TABLE public.expense_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  share_amount BIGINT NOT NULL CHECK (share_amount >= 0),
  CONSTRAINT uq_expense_shares_expense_user UNIQUE (expense_id, user_id)
);

CREATE INDEX idx_expense_shares_user
  ON public.expense_shares (user_id);

-- 8. settlements
CREATE TABLE public.settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.shared_spaces(id) ON DELETE CASCADE,
  from_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  to_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount BIGINT NOT NULL CHECK (amount > 0),
  settled_at TIMESTAMPTZ NOT NULL,
  note TEXT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
  client_request_id UUID NOT NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reversed_at TIMESTAMPTZ NULL,
  reversed_by UUID NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reversal_reason TEXT NULL,
  CONSTRAINT chk_settlements_distinct_parties CHECK (from_user_id <> to_user_id),
  CONSTRAINT uq_settlements_space_request UNIQUE (space_id, client_request_id),
  CONSTRAINT chk_settlements_reversal_fields CHECK (
    (status = 'active' AND reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL)
    OR
    (status = 'reversed' AND reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(btrim(coalesce(reversal_reason, ''))) > 0)
  )
);

CREATE INDEX idx_settlements_space_settled
  ON public.settlements (space_id, settled_at DESC, created_at DESC);

-- Server-side updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_expenses_set_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Max 2 members per workspace enforcement trigger
CREATE OR REPLACE FUNCTION public.enforce_space_member_capacity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*)
    INTO v_count
    FROM public.space_members
   WHERE space_id = NEW.space_id;

  IF v_count >= 2 THEN
    RAISE EXCEPTION 'Workspace capacity reached: maximum 2 active members allowed';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_space_member_capacity() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_space_members_capacity
  BEFORE INSERT ON public.space_members
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_space_member_capacity();

-- Transactional integrity for active expenses & exact 2-member shares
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
  v_matching_members INTEGER;
BEGIN
  v_expense_id := CASE
    WHEN TG_TABLE_NAME = 'expenses' THEN COALESCE(NEW.id, OLD.id)
    ELSE COALESCE(NEW.expense_id, OLD.expense_id)
  END;

  SELECT *
    INTO v_expense
    FROM public.expenses
   WHERE id = v_expense_id;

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

  SELECT COUNT(*), COALESCE(SUM(es.share_amount), 0)
    INTO v_share_count, v_share_sum
    FROM public.expense_shares es
   WHERE es.expense_id = v_expense.id;

  IF v_share_count <> 2 THEN
    RAISE EXCEPTION 'Active expense must have exactly 2 expense_shares (found %)', v_share_count;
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

CREATE CONSTRAINT TRIGGER trg_expenses_integrity_deferred
  AFTER INSERT OR UPDATE ON public.expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_expense_shares_integrity();

CREATE CONSTRAINT TRIGGER trg_expense_shares_integrity_deferred
  AFTER INSERT OR UPDATE OR DELETE ON public.expense_shares
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_expense_shares_integrity();
