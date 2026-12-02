-- 0003_workspace_auth_rpcs.sql
-- Shared Expense MVP: Auth profile trigger & Workspace/Invitation RPCs

-- 1. Profile trigger on auth.users (special exception: auth.uid() may be NULL during signup)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_display_name TEXT;
BEGIN
  v_display_name := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'display_name', '')), '');
  IF v_display_name IS NULL THEN
    v_display_name := NULLIF(btrim(split_part(COALESCE(NEW.email, ''), '@', 1)), '');
  END IF;
  IF v_display_name IS NULL THEN
    v_display_name := 'User';
  END IF;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, left(v_display_name, 100))
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 2. Create Shared Workspace + seed 7 default categories
CREATE OR REPLACE FUNCTION public.create_shared_space(p_name TEXT)
RETURNS public.shared_spaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_name TEXT := btrim(COALESCE(p_name, ''));
  v_space public.shared_spaces%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_clean_name) = 0 OR length(v_clean_name) > 100 THEN
    RAISE EXCEPTION 'Workspace name must be between 1 and 100 characters';
  END IF;

  -- Serialize per user to prevent concurrent double workspace creation
  PERFORM 1 FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  IF EXISTS (SELECT 1 FROM public.space_members WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'User already belongs to an active workspace';
  END IF;

  INSERT INTO public.shared_spaces (name, currency, created_by)
  VALUES (v_clean_name, 'IDR', v_user_id)
  RETURNING * INTO v_space;

  INSERT INTO public.space_members (space_id, user_id, role)
  VALUES (v_space.id, v_user_id, 'owner');

  INSERT INTO public.categories (space_id, name, icon, is_active)
  VALUES
    (v_space.id, 'Food & Drinks', 'utensils', true),
    (v_space.id, 'Transportation', 'car', true),
    (v_space.id, 'Shopping', 'shopping-bag', true),
    (v_space.id, 'Bills', 'receipt', true),
    (v_space.id, 'Entertainment', 'film', true),
    (v_space.id, 'Travel', 'plane', true),
    (v_space.id, 'Others', 'tag', true);

  RETURN v_space;
END;
$$;

REVOKE ALL ON FUNCTION public.create_shared_space(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_shared_space(TEXT) TO authenticated;

-- 3. Update Shared Workspace Name (restricted RPC; system columns untouched)
CREATE OR REPLACE FUNCTION public.update_shared_space_name(p_space_id UUID, p_name TEXT)
RETURNS public.shared_spaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_name TEXT := btrim(COALESCE(p_name, ''));
  v_space public.shared_spaces%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  IF length(v_clean_name) = 0 OR length(v_clean_name) > 100 THEN
    RAISE EXCEPTION 'Workspace name must be between 1 and 100 characters';
  END IF;

  UPDATE public.shared_spaces
     SET name = v_clean_name
   WHERE id = p_space_id
  RETURNING * INTO v_space;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  RETURN v_space;
END;
$$;

REVOKE ALL ON FUNCTION public.update_shared_space_name(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_shared_space_name(UUID, TEXT) TO authenticated;

-- 4. Create Space Invitation (cryptographic token, SHA-256 hash stored, raw token returned once)
CREATE OR REPLACE FUNCTION public.create_space_invitation(
  p_space_id UUID,
  p_invited_email TEXT DEFAULT NULL
)
RETURNS TABLE (
  invitation_id UUID,
  raw_token TEXT,
  expires_at TIMESTAMPTZ,
  invited_email VARCHAR(255)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_member_count INTEGER;
  v_clean_email VARCHAR(255);
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_expires_at TIMESTAMPTZ := now() + interval '7 days';
  v_inv_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  PERFORM 1 FROM public.shared_spaces WHERE id = p_space_id FOR UPDATE;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = p_space_id;

  IF v_member_count >= 2 THEN
    RAISE EXCEPTION 'Workspace already has 2 active members';
  END IF;

  v_clean_email := NULLIF(lower(btrim(COALESCE(p_invited_email, ''))), '');

  -- Expire any previous unaccepted invitations so only the latest link remains active
  UPDATE public.space_invitations si
     SET expires_at = now()
   WHERE si.space_id = p_space_id
     AND si.accepted_at IS NULL
     AND si.expires_at > now();

  v_raw_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(convert_to(v_raw_token, 'UTF8'), 'sha256'), 'hex');

  INSERT INTO public.space_invitations (
    space_id,
    invited_email,
    token_hash,
    expires_at,
    created_by
  )
  VALUES (
    p_space_id,
    v_clean_email,
    v_token_hash,
    v_expires_at,
    v_user_id
  )
  RETURNING id INTO v_inv_id;

  RETURN QUERY
  SELECT v_inv_id, v_raw_token, v_expires_at, v_clean_email;
END;
$$;

REVOKE ALL ON FUNCTION public.create_space_invitation(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_space_invitation(UUID, TEXT) TO authenticated;

-- 5. Public Invitation Preview (non-financial metadata only)
CREATE OR REPLACE FUNCTION public.preview_space_invitation(p_token TEXT)
RETURNS TABLE (
  status TEXT,
  space_name VARCHAR(100),
  owner_display_name VARCHAR(100),
  expires_at TIMESTAMPTZ,
  requires_email_match BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_token TEXT := btrim(COALESCE(p_token, ''));
  v_token_hash TEXT;
  v_inv public.space_invitations%ROWTYPE;
  v_space_name VARCHAR(100);
  v_owner_name VARCHAR(100);
  v_member_count INTEGER;
BEGIN
  IF length(v_clean_token) < 16 THEN
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::VARCHAR(100), NULL::VARCHAR(100), NULL::TIMESTAMPTZ, false;
    RETURN;
  END IF;

  v_token_hash := encode(extensions.digest(convert_to(v_clean_token, 'UTF8'), 'sha256'), 'hex');

  SELECT *
    INTO v_inv
    FROM public.space_invitations si
   WHERE si.token_hash = v_token_hash;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::VARCHAR(100), NULL::VARCHAR(100), NULL::TIMESTAMPTZ, false;
    RETURN;
  END IF;

  SELECT s.name
    INTO v_space_name
    FROM public.shared_spaces s
   WHERE s.id = v_inv.space_id;

  SELECT p.display_name
    INTO v_owner_name
    FROM public.space_members sm
    JOIN public.profiles p ON p.id = sm.user_id
   WHERE sm.space_id = v_inv.space_id
     AND sm.role = 'owner'
   LIMIT 1;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = v_inv.space_id;

  IF v_inv.accepted_at IS NOT NULL THEN
    RETURN QUERY SELECT 'used'::TEXT, v_space_name, v_owner_name, v_inv.expires_at, (v_inv.invited_email IS NOT NULL);
    RETURN;
  END IF;

  IF v_member_count >= 2 THEN
    RETURN QUERY SELECT 'workspace_full'::TEXT, v_space_name, v_owner_name, v_inv.expires_at, (v_inv.invited_email IS NOT NULL);
    RETURN;
  END IF;

  IF v_inv.expires_at <= now() THEN
    RETURN QUERY SELECT 'expired'::TEXT, v_space_name, v_owner_name, v_inv.expires_at, (v_inv.invited_email IS NOT NULL);
    RETURN;
  END IF;

  RETURN QUERY SELECT 'valid'::TEXT, v_space_name, v_owner_name, v_inv.expires_at, (v_inv.invited_email IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.preview_space_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_space_invitation(TEXT) TO anon, authenticated;

-- 6. Accept Space Invitation (transactional, single-use, max 2 members)
CREATE OR REPLACE FUNCTION public.accept_space_invitation(p_token TEXT)
RETURNS TABLE (
  space_id UUID,
  space_name VARCHAR(100)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user_email TEXT := lower(btrim(COALESCE(auth.jwt() ->> 'email', '')));
  v_clean_token TEXT := btrim(COALESCE(p_token, ''));
  v_token_hash TEXT;
  v_inv public.space_invitations%ROWTYPE;
  v_space public.shared_spaces%ROWTYPE;
  v_existing_space_id UUID;
  v_member_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF length(v_clean_token) < 16 THEN
    RAISE EXCEPTION 'Invalid invitation token';
  END IF;

  -- Ensure profile exists and serialize per user
  PERFORM 1 FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  SELECT sm.space_id
    INTO v_existing_space_id
    FROM public.space_members sm
   WHERE sm.user_id = v_user_id;

  v_token_hash := encode(extensions.digest(convert_to(v_clean_token, 'UTF8'), 'sha256'), 'hex');

  SELECT *
    INTO v_inv
    FROM public.space_invitations si
   WHERE si.token_hash = v_token_hash;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invitation token';
  END IF;

  -- Parent-first lock on target workspace
  SELECT *
    INTO v_space
    FROM public.shared_spaces s
   WHERE s.id = v_inv.space_id
   FOR UPDATE;

  IF v_existing_space_id IS NOT NULL THEN
    IF v_existing_space_id = v_inv.space_id THEN
      RAISE EXCEPTION 'You are already a member of this workspace';
    ELSE
      RAISE EXCEPTION 'You already belong to another active workspace';
    END IF;
  END IF;

  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invitation link has already been used';
  END IF;

  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'This invitation link has expired';
  END IF;

  IF v_inv.invited_email IS NOT NULL AND v_inv.invited_email <> v_user_email THEN
    RAISE EXCEPTION 'This invitation was issued for a different email address';
  END IF;

  SELECT COUNT(*)
    INTO v_member_count
    FROM public.space_members sm
   WHERE sm.space_id = v_inv.space_id;

  IF v_member_count >= 2 THEN
    RAISE EXCEPTION 'Workspace is already full (maximum 2 members)';
  END IF;

  INSERT INTO public.space_members (space_id, user_id, role)
  VALUES (v_inv.space_id, v_user_id, 'member');

  UPDATE public.space_invitations
     SET accepted_at = now(),
         accepted_by = v_user_id
   WHERE id = v_inv.id;

  RETURN QUERY
  SELECT v_space.id, v_space.name;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_space_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_space_invitation(TEXT) TO authenticated;
