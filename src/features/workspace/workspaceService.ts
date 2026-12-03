import {
  isNonEmptyString,
  mapSupabaseServiceError,
  mapThrownServiceError,
  type RpcErrorLike,
  type ServiceDomainErrorRule,
  type ServiceErrorCategory,
} from '@/lib/serviceErrors';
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

export class WorkspaceServiceError extends Error {
  readonly code: ServiceErrorCategory;

  constructor(message: string, code: ServiceErrorCategory) {
    super(message);
    this.name = 'WorkspaceServiceError';
    this.code = code;
  }
}

const WORKSPACE_ERROR_RULES: readonly ServiceDomainErrorRule[] = [
  {
    matches: (text) => text.includes('workspace name must be'),
    category: 'VALIDATION_ERROR',
    message: 'Nama workspace harus berisi 1 hingga 100 karakter.',
  },
  {
    matches: (text) => text.includes('user profile not found'),
    category: 'NOT_FOUND',
    message: 'Profil pengguna tidak ditemukan. Silakan masuk ulang.',
  },
  {
    matches: (text) =>
      text.includes('already belongs to an active workspace') ||
      text.includes('already belong to another active workspace'),
    category: 'CONFLICT',
    message: 'Akun Anda sudah tergabung dalam workspace aktif lain.',
  },
  {
    matches: (text) => text.includes('already a member of this workspace'),
    category: 'CONFLICT',
    message: 'Anda sudah menjadi anggota workspace ini.',
  },
  {
    matches: (text) =>
      text.includes('already has 2 active members') ||
      text.includes('workspace is already full'),
    category: 'CONFLICT',
    message: 'Workspace sudah penuh (maksimal 2 anggota aktif).',
  },
  {
    matches: (text) => text.includes('invalid invitation token'),
    category: 'VALIDATION_ERROR',
    message: 'Tautan undangan tidak valid.',
  },
  {
    matches: (text) => text.includes('invitation link has already been used'),
    category: 'CONFLICT',
    message: 'Tautan undangan ini sudah pernah digunakan.',
  },
  {
    matches: (text) => text.includes('invitation link has expired'),
    category: 'CONFLICT',
    message: 'Tautan undangan ini telah kedaluwarsa.',
  },
  {
    matches: (text) => text.includes('different email address'),
    category: 'FORBIDDEN',
    message: 'Undangan ini hanya berlaku untuk alamat email yang didaftarkan.',
  },
  {
    matches: (text) => text.includes('workspace not found'),
    category: 'NOT_FOUND',
    message: 'Workspace tidak ditemukan.',
  },
];

function throwMappedWorkspaceError(
  error: RpcErrorLike,
  fallbackMessage: string,
): never {
  const mapped = mapSupabaseServiceError(error, {
    context: 'workspaceService',
    fallbackMessage,
    domainRules: WORKSPACE_ERROR_RULES,
  });
  throw new WorkspaceServiceError(mapped.message, mapped.category);
}

function throwThrownWorkspaceError(
  error: unknown,
  fallbackMessage: string,
): never {
  if (error instanceof WorkspaceServiceError) {
    throw error;
  }
  const mapped = mapThrownServiceError(error, fallbackMessage);
  throw new WorkspaceServiceError(mapped.message, mapped.category);
}

export async function fetchCurrentWorkspace(
  userId: string,
): Promise<WorkspaceContextData | null> {
  if (!isNonEmptyString(userId)) {
    throw new WorkspaceServiceError('Identitas pengguna tidak valid.', 'VALIDATION_ERROR');
  }

  let myMembership: SpaceMemberRow | null;
  let memberError: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('space_members')
      .select('id, space_id, user_id, role, joined_at')
      .eq('user_id', userId.trim())
      .maybeSingle<SpaceMemberRow>();
    myMembership = res.data;
    memberError = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal memuat keanggotaan workspace.');
  }

  if (memberError) {
    throwMappedWorkspaceError(memberError, 'Gagal memuat keanggotaan workspace.');
  }

  if (!myMembership) {
    return null;
  }

  let spaceResult: { data: SharedSpaceRow | null; error: RpcErrorLike | null };
  let membersResult: { data: SpaceMemberRow[] | null; error: RpcErrorLike | null };
  try {
    [spaceResult, membersResult] = await Promise.all([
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
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal memuat data workspace.');
  }

  if (spaceResult.error) {
    throwMappedWorkspaceError(spaceResult.error, 'Gagal memuat data workspace.');
  }
  if (membersResult.error) {
    throwMappedWorkspaceError(
      membersResult.error,
      'Gagal memuat daftar anggota workspace.',
    );
  }
  if (!spaceResult.data) {
    throw new WorkspaceServiceError('Workspace tidak ditemukan.', 'NOT_FOUND');
  }

  const memberRows = membersResult.data ?? [];
  const memberIds = memberRows.map((m) => m.user_id);

  let profileRows: ProfileRow[] | null;
  let profilesError: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('profiles')
      .select('id, display_name, created_at, updated_at')
      .in('id', memberIds)
      .returns<ProfileRow[]>();
    profileRows = res.data;
    profilesError = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal memuat profil anggota workspace.');
  }

  if (profilesError) {
    throwMappedWorkspaceError(
      profilesError,
      'Gagal memuat profil anggota workspace.',
    );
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
  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('create_shared_space', {
      p_name: name,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal membuat workspace baru.');
  }

  if (error) {
    throwMappedWorkspaceError(error, 'Gagal membuat workspace baru.');
  }

  return data as SharedSpaceRow;
}

export async function createSpaceInvitation(
  spaceId: string,
  invitedEmail?: string | null,
): Promise<CreatedInvitation> {
  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('create_space_invitation', {
      p_space_id: spaceId,
      p_invited_email: invitedEmail?.trim() ? invitedEmail.trim() : null,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal membuat tautan undangan.');
  }

  if (error) {
    throwMappedWorkspaceError(error, 'Gagal membuat tautan undangan.');
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new WorkspaceServiceError('Gagal membuat tautan undangan.', 'INVALID_RESPONSE');
  }

  return row as CreatedInvitation;
}

export async function fetchLatestPendingInvitation(
  spaceId: string,
): Promise<SpaceInvitationRow | null> {
  if (!isNonEmptyString(spaceId)) {
    throw new WorkspaceServiceError('ID workspace tidak valid.', 'VALIDATION_ERROR');
  }

  let data: SpaceInvitationRow | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('space_invitations')
      .select(
        'id, space_id, invited_email, expires_at, accepted_at, accepted_by, created_by, created_at',
      )
      .eq('space_id', spaceId.trim())
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle<SpaceInvitationRow>();
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal memeriksa tautan undangan aktif.');
  }

  if (error) {
    throwMappedWorkspaceError(error, 'Gagal memeriksa tautan undangan aktif.');
  }

  return data ?? null;
}

export async function previewSpaceInvitation(
  token: string,
): Promise<InvitationPreview> {
  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('preview_space_invitation', {
      p_token: token,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal memeriksa detail undangan.');
  }

  if (error) {
    throwMappedWorkspaceError(error, 'Gagal memeriksa detail undangan.');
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
  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('accept_space_invitation', {
      p_token: token,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownWorkspaceError(err, 'Gagal menerima undangan workspace.');
  }

  if (error) {
    throwMappedWorkspaceError(error, 'Gagal menerima undangan workspace.');
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new WorkspaceServiceError('Gagal bergabung ke workspace.', 'INVALID_RESPONSE');
  }

  return row as { space_id: string; space_name: string };
}
