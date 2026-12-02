import { supabase } from '@/lib/supabase';
import type { CategoryRow, ProfileRow, SharedSpaceRow } from '@/types/database';

export async function fetchWorkspaceCategories(
  spaceId: string,
): Promise<CategoryRow[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, space_id, name, icon, is_active, created_at')
    .eq('space_id', spaceId)
    .order('is_active', { ascending: false })
    .order('created_at', { ascending: true })
    .returns<CategoryRow[]>();

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export interface ManageCategoryInput {
  spaceId: string;
  action: 'create' | 'rename' | 'toggle_active' | 'delete';
  categoryId?: string;
  name?: string;
  icon?: string;
  isActive?: boolean;
}

export async function manageCategory(
  input: ManageCategoryInput,
): Promise<CategoryRow> {
  const { data, error } = await supabase.rpc('manage_category', {
    p_space_id: input.spaceId,
    p_action: input.action,
    p_category_id: input.categoryId ?? null,
    p_name: input.name ?? null,
    p_icon: input.icon ?? 'tag',
    p_is_active: input.isActive ?? true,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as CategoryRow;
}

export async function updateProfileDisplayName(
  userId: string,
  displayName: string,
): Promise<ProfileRow> {
  const { data, error } = await supabase
    .from('profiles')
    .update({ display_name: displayName.trim() })
    .eq('id', userId)
    .select('id, display_name, created_at, updated_at')
    .single<ProfileRow>();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function updateWorkspaceName(
  spaceId: string,
  name: string,
): Promise<SharedSpaceRow> {
  const { data, error } = await supabase.rpc('update_shared_space_name', {
    p_space_id: spaceId,
    p_name: name.trim(),
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as SharedSpaceRow;
}
