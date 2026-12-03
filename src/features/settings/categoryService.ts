import {
  isNonEmptyString,
  mapSupabaseServiceError,
  mapThrownServiceError,
  type RpcErrorLike,
  type ServiceDomainErrorRule,
  type ServiceErrorCategory,
} from '@/lib/serviceErrors';
import { supabase } from '@/lib/supabase';
import type { CategoryRow, ProfileRow, SharedSpaceRow } from '@/types/database';

export class CategoryServiceError extends Error {
  readonly code: ServiceErrorCategory;

  constructor(message: string, code: ServiceErrorCategory) {
    super(message);
    this.name = 'CategoryServiceError';
    this.code = code;
  }
}

const CATEGORY_ERROR_RULES: readonly ServiceDomainErrorRule[] = [
  {
    matches: (text) => text.includes('category with this name already exists'),
    category: 'CONFLICT',
    message: 'Kategori dengan nama tersebut sudah ada di workspace.',
  },
  {
    matches: (text) => text.includes('category name must be'),
    category: 'VALIDATION_ERROR',
    message: 'Nama kategori harus berisi 1 hingga 60 karakter.',
  },
  {
    matches: (text) => text.includes('category not found in this workspace'),
    category: 'NOT_FOUND',
    message: 'Kategori tidak ditemukan di workspace ini.',
  },
  {
    matches: (text) => text.includes('at least one active category must remain'),
    category: 'CONFLICT',
    message: 'Minimal harus ada satu kategori aktif di workspace.',
  },
  {
    matches: (text) => text.includes('used categories cannot be permanently deleted'),
    category: 'CONFLICT',
    message:
      'Kategori yang sudah dipakai pada pengeluaran tidak dapat dihapus permanen; silakan nonaktifkan.',
  },
  {
    matches: (text) => text.includes('workspace name must be'),
    category: 'VALIDATION_ERROR',
    message: 'Nama workspace harus berisi 1 hingga 100 karakter.',
  },
  {
    matches: (text) => text.includes('workspace not found'),
    category: 'NOT_FOUND',
    message: 'Workspace tidak ditemukan.',
  },
  {
    matches: (text) =>
      text.includes('category id is required') ||
      text.includes('category action is required') ||
      text.includes('invalid category action') ||
      text.includes('active status'),
    category: 'VALIDATION_ERROR',
    message: 'Permintaan pengaturan kategori tidak valid.',
  },
];

function throwMappedCategoryError(
  error: RpcErrorLike,
  fallbackMessage: string,
): never {
  const mapped = mapSupabaseServiceError(error, {
    context: 'categoryService',
    fallbackMessage,
    domainRules: CATEGORY_ERROR_RULES,
  });
  throw new CategoryServiceError(mapped.message, mapped.category);
}

function throwThrownCategoryError(
  error: unknown,
  fallbackMessage: string,
): never {
  if (error instanceof CategoryServiceError) {
    throw error;
  }
  const mapped = mapThrownServiceError(error, fallbackMessage);
  throw new CategoryServiceError(mapped.message, mapped.category);
}

export async function fetchWorkspaceCategories(
  spaceId: string,
): Promise<CategoryRow[]> {
  if (!isNonEmptyString(spaceId)) {
    throw new CategoryServiceError('ID workspace tidak valid.', 'VALIDATION_ERROR');
  }

  let data: CategoryRow[] | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('categories')
      .select('id, space_id, name, icon, is_active, created_at')
      .eq('space_id', spaceId.trim())
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: true })
      .returns<CategoryRow[]>();
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownCategoryError(err, 'Gagal memuat daftar kategori.');
  }

  if (error) {
    throwMappedCategoryError(error, 'Gagal memuat daftar kategori.');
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
  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('manage_category', {
      p_space_id: input.spaceId,
      p_action: input.action,
      p_category_id: input.categoryId ?? null,
      p_name: input.name ?? null,
      p_icon: input.icon ?? 'tag',
      p_is_active: input.isActive ?? true,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownCategoryError(err, 'Gagal memperbarui kategori.');
  }

  if (error) {
    throwMappedCategoryError(error, 'Gagal memperbarui kategori.');
  }

  return data as CategoryRow;
}

export async function updateProfileDisplayName(
  userId: string,
  displayName: string,
): Promise<ProfileRow> {
  if (!isNonEmptyString(userId) || !isNonEmptyString(displayName)) {
    throw new CategoryServiceError(
      'Identitas pengguna dan nama tampilan wajib diisi.',
      'VALIDATION_ERROR',
    );
  }

  let data: ProfileRow | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('profiles')
      .update({ display_name: displayName.trim() })
      .eq('id', userId.trim())
      .select('id, display_name, created_at, updated_at')
      .single<ProfileRow>();
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownCategoryError(err, 'Gagal memperbarui nama tampilan.');
  }

  if (error) {
    throwMappedCategoryError(error, 'Gagal memperbarui nama tampilan.');
  }

  if (!data) {
    throw new CategoryServiceError('Profil pengguna tidak ditemukan.', 'NOT_FOUND');
  }

  return data;
}

export async function updateWorkspaceName(
  spaceId: string,
  name: string,
): Promise<SharedSpaceRow> {
  if (!isNonEmptyString(spaceId) || !isNonEmptyString(name)) {
    throw new CategoryServiceError(
      'ID workspace dan nama workspace wajib diisi.',
      'VALIDATION_ERROR',
    );
  }

  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('update_shared_space_name', {
      p_space_id: spaceId.trim(),
      p_name: name.trim(),
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownCategoryError(err, 'Gagal memperbarui nama workspace.');
  }

  if (error) {
    throwMappedCategoryError(error, 'Gagal memperbarui nama workspace.');
  }

  return data as SharedSpaceRow;
}
