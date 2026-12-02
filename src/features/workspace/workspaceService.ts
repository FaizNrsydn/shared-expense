import { supabase } from '@/lib/supabase';
import type {
  ProfileRow,
  SharedSpaceRow,
  SpaceInvitationRow,
  SpaceMemberRow,
} from '@/types/database';
import type {
  CreatedInvitation,
  InvitationPreview,
  WorkspaceContextData,
  WorkspaceMember,
} from '@/types/domain';

export async function fetchCurrentWorkspace(
  userId: string,
): Promise<WorkspaceContextData | null> {
  const { data: myMembership, error: memberError } = await supabase
    .from('space_members')
    .select('id, space_id, user_id, role, joined_at')
    .eq('user_id', userId)
    .maybeSingle<SpaceMemberRow>();

  if (memberError) {
    throw new Error(memberError.message);
  }

  if (!myMembership) {
    return null;
  }

  const [spaceResult, membersResult] = await Promise.all([
    supabase
      .from('shared_spaces')
      .select('id, name, currency, created_by, created_at')
      .eq('id', myMembership.space_id)
      .single<SharedSpaceRow>(),
    supabase
      .from('space_members')
      .select('id, space_id, user_id, role, joined_at')
      .eq('space_id', myMembership.space_id)
      .order('joined_at', { ascending: true })
      .order('user_id', { ascending: true })
      .returns<SpaceMemberRow[]>(),
  ]);

  if (spaceResult.error) {
    throw new Error(spaceResult.error.message);
  }
  if (membersResult.error) {
    throw new Error(membersResult.error.message);
  }

  const memberRows = membersResult.data ?? [];
  const memberIds = memberRows.map((m) => m.user_id);

  const { data: profileRows, error: profilesError } = await supabase
    .from('profiles')
    .select('id, display_name, created_at, updated_at')
    .in('id', memberIds)
    .returns<ProfileRow[]>();

  if (profilesError) {
    throw new Error(profilesError.message);
  }

  const profileMap = new Map(
    (profileRows ?? []).map((profile) => [profile.id, profile.display_name]),
  );

  const members: WorkspaceMember[] = memberRows.map((m) => ({
    ...m,
    display_name: profileMap.get(m.user_id) ?? 'Pengguna',
  }));

  const currentUserMember =
    members.find((m) => m.user_id === userId) ?? {
      ...myMembership,
      display_name: profileMap.get(userId) ?? 'Anda',
    };

  const partnerMember = members.find((m) => m.user_id !== userId) ?? null;

  return {
    space: spaceResult.data,
    members,
    currentUserMember,
    partnerMember,
    isReady: members.length === 2,
  };
}

export async function createSharedSpace(
  name: string,
): Promise<SharedSpaceRow> {
  const { data, error } = await supabase.rpc('create_shared_space', {
    p_name: name,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as SharedSpaceRow;
}

export async function createSpaceInvitation(
  spaceId: string,
  invitedEmail?: string | null,
): Promise<CreatedInvitation> {
  const { data, error } = await supabase.rpc('create_space_invitation', {
    p_space_id: spaceId,
    p_invited_email: invitedEmail?.trim() ? invitedEmail.trim() : null,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error('Gagal membuat tautan undangan');
  }

  return row as CreatedInvitation;
}

export async function fetchLatestPendingInvitation(
  spaceId: string,
): Promise<SpaceInvitationRow | null> {
  const { data, error } = await supabase
    .from('space_invitations')
    .select(
      'id, space_id, invited_email, expires_at, accepted_at, accepted_by, created_by, created_at',
    )
    .eq('space_id', spaceId)
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<SpaceInvitationRow>();

  if (error) {
    throw new Error(error.message);
  }

  return data ?? null;
}

export async function previewSpaceInvitation(
  token: string,
): Promise<InvitationPreview> {
  const { data, error } = await supabase.rpc('preview_space_invitation', {
    p_token: token,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return {
      status: 'invalid',
      space_name: null,
      owner_display_name: null,
      expires_at: null,
      requires_email_match: false,
    };
  }

  return row as InvitationPreview;
}

export async function acceptSpaceInvitation(
  token: string,
): Promise<{ space_id: string; space_name: string }> {
  const { data, error } = await supabase.rpc('accept_space_invitation', {
    p_token: token,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error('Gagal bergabung ke workspace');
  }

  return row as { space_id: string; space_name: string };
}
