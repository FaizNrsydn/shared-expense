import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import type { CategoryRow } from '@/types/database';
import type { WorkspaceContextData } from '@/types/domain';
import {
  useCategories,
  useManageCategory,
  useUpdateProfileDisplayName,
  useUpdateWorkspaceName,
} from './useCategories';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  CATEGORY_ICON_OPTIONS,
  CategoryIcon,
} from '@/components/ui/CategoryIcon';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';

const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, 'Nama tampilan minimal 2 karakter')
    .max(100, 'Nama tampilan maksimal 100 karakter'),
});

const workspaceSchema = z.object({
  workspaceName: z
    .string()
    .trim()
    .min(2, 'Nama workspace minimal 2 karakter')
    .max(100, 'Nama workspace maksimal 100 karakter'),
});

export function SettingsPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const { showToast } = useToast();

  const { data: categories, isLoading: categoriesLoading } = useCategories(
    workspace.space.id,
  );
  const updateProfileMutation = useUpdateProfileDisplayName();
  const updateWorkspaceMutation = useUpdateWorkspaceName(workspace.space.id);
  const manageCategoryMutation = useManageCategory(workspace.space.id);

  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryIcon, setNewCategoryIcon] = useState('tag');
  const [editingCategory, setEditingCategory] = useState<CategoryRow | null>(
    null,
  );
  const [editCategoryName, setEditCategoryName] = useState('');
  const [editCategoryIcon, setEditCategoryIcon] = useState('tag');

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: {
      displayName: workspace.currentUserMember.display_name,
    },
  });

  const workspaceForm = useForm<z.infer<typeof workspaceSchema>>({
    resolver: zodResolver(workspaceSchema),
    values: {
      workspaceName: workspace.space.name,
    },
  });

  const onSaveProfile = async (values: z.infer<typeof profileSchema>) => {
    try {
      await updateProfileMutation.mutateAsync({
        userId: workspace.currentUserMember.user_id,
        displayName: values.displayName,
      });
      showToast('Nama profil berhasil diperbarui.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal memperbarui profil.',
        'error',
      );
    }
  };

  const onSaveWorkspace = async (values: z.infer<typeof workspaceSchema>) => {
    try {
      await updateWorkspaceMutation.mutateAsync(values.workspaceName);
      showToast('Nama workspace berhasil diperbarui.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal memperbarui workspace.',
        'error',
      );
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      showToast('Nama kategori wajib diisi.', 'error');
      return;
    }
    try {
      await manageCategoryMutation.mutateAsync({
        action: 'create',
        name: trimmed,
        icon: newCategoryIcon,
      });
      setNewCategoryName('');
      setNewCategoryIcon('tag');
      showToast('Kategori baru ditambahkan.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menambah kategori.',
        'error',
      );
    }
  };

  const handleSaveCategoryEdit = async () => {
    if (!editingCategory) return;
    const trimmed = editCategoryName.trim();
    if (!trimmed) {
      showToast('Nama kategori wajib diisi.', 'error');
      return;
    }
    try {
      await manageCategoryMutation.mutateAsync({
        action: 'rename',
        categoryId: editingCategory.id,
        name: trimmed,
        icon: editCategoryIcon,
      });
      setEditingCategory(null);
      showToast('Kategori berhasil diperbarui.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal memperbarui kategori.',
        'error',
      );
    }
  };

  const handleToggleCategory = async (category: CategoryRow) => {
    try {
      await manageCategoryMutation.mutateAsync({
        action: 'toggle_active',
        categoryId: category.id,
        isActive: !category.is_active,
      });
      showToast(
        category.is_active
          ? 'Kategori dinonaktifkan.'
          : 'Kategori diaktifkan kembali.',
        'success',
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal mengubah status kategori.',
        'error',
      );
    }
  };

  const handleDeleteCategory = async (category: CategoryRow) => {
    try {
      await manageCategoryMutation.mutateAsync({
        action: 'delete',
        categoryId: category.id,
      });
      showToast('Kategori berhasil dihapus.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menghapus kategori.',
        'error',
      );
    }
  };

  return (
    <AppShell
      title="Settings"
      subtitle="Kelola profil Anda, workspace, dan kategori pengeluaran."
      workspace={workspace}
    >
      <div className="space-y-6 max-w-3xl">
        <div className="grid gap-6 md:grid-cols-2">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#F3F6FA]">
              Profil Pengguna
            </h2>
            <form
              onSubmit={profileForm.handleSubmit(onSaveProfile)}
              className="space-y-3"
            >
              <Input
                label="Nama Tampilan"
                error={profileForm.formState.errors.displayName?.message}
                {...profileForm.register('displayName')}
              />
              <Button
                type="submit"
                size="sm"
                isLoading={updateProfileMutation.isPending}
              >
                Simpan Nama
              </Button>
            </form>
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#F3F6FA]">
              Workspace ({workspace.space.currency})
            </h2>
            <form
              onSubmit={workspaceForm.handleSubmit(onSaveWorkspace)}
              className="space-y-3"
            >
              <Input
                label="Nama Workspace"
                error={workspaceForm.formState.errors.workspaceName?.message}
                {...workspaceForm.register('workspaceName')}
              />
              <Button
                type="submit"
                size="sm"
                isLoading={updateWorkspaceMutation.isPending}
              >
                Simpan Workspace
              </Button>
            </form>
          </Card>
        </div>

        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#22C58B]" />
            <h2 className="text-base font-semibold text-[#F3F6FA]">
              Anggota Workspace (2/2)
            </h2>
          </div>
          <p className="text-xs text-[#929EAD]">
            Pada versi MVP, keanggotaan workspace bersifat tetap untuk 2
            pengguna.
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {workspace.members.map((member) => (
              <div
                key={member.user_id}
                className="rounded-xl bg-[#111821] border border-[#263241] px-4 py-3 flex items-center justify-between gap-2"
              >
                <span className="text-sm font-medium text-[#F3F6FA] truncate">
                  {member.display_name}
                  {member.user_id === workspace.currentUserMember.user_id
                    ? ' (Anda)'
                    : ''}
                </span>
                <Badge variant={member.role === 'owner' ? 'green' : 'neutral'}>
                  {member.role}
                </Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#F3F6FA]">
              Kategori Pengeluaran
            </h2>
            <p className="text-xs text-[#929EAD] mt-0.5">
              Kategori yang sudah digunakan pada transaksi tidak dapat dihapus
              permanen, namun dapat dinonaktifkan.
            </p>
          </div>

          <form
            onSubmit={handleCreateCategory}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="Nama kategori baru..."
              maxLength={60}
              className="flex-1 h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3.5 text-sm text-[#F3F6FA] placeholder:text-[#929EAD]/60 focus:outline-none focus:border-[#22C58B]"
            />
            <select
              aria-label="Ikon kategori baru"
              value={newCategoryIcon}
              onChange={(e) => setNewCategoryIcon(e.target.value)}
              className="h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
            >
              {CATEGORY_ICON_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              size="md"
              isLoading={manageCategoryMutation.isPending}
            >
              <Plus className="h-4 w-4" />
              Tambah
            </Button>
          </form>

          {categoriesLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <div className="space-y-2">
              {(categories ?? []).map((cat) => (
                <div
                  key={cat.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#111821] border border-[#263241] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#151D27] border border-[#263241] text-[#22C58B]">
                      <CategoryIcon icon={cat.icon} className="h-4 w-4" />
                    </div>
                    <span
                      className={[
                        'text-sm font-medium truncate',
                        cat.is_active
                          ? 'text-[#F3F6FA]'
                          : 'text-[#929EAD] line-through',
                      ].join(' ')}
                    >
                      {cat.name}
                    </span>
                    {!cat.is_active && <Badge variant="neutral">Nonaktif</Badge>}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingCategory(cat);
                        setEditCategoryName(cat.name);
                        setEditCategoryIcon(cat.icon);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleToggleCategory(cat)}
                      disabled={manageCategoryMutation.isPending}
                    >
                      {cat.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Hapus kategori ${cat.name}`}
                      onClick={() => void handleDeleteCategory(cat)}
                      disabled={manageCategoryMutation.isPending}
                      className="text-[#F16B75] hover:text-[#F16B75]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(editingCategory)}
        onClose={() => setEditingCategory(null)}
        title="Edit Kategori"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setEditingCategory(null)}
            >
              Batal
            </Button>
            <Button
              onClick={handleSaveCategoryEdit}
              isLoading={manageCategoryMutation.isPending}
            >
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Nama Kategori"
            value={editCategoryName}
            onChange={(e) => setEditCategoryName(e.target.value)}
            maxLength={60}
          />
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#929EAD]">
              Ikon
            </label>
            <select
              value={editCategoryIcon}
              onChange={(e) => setEditCategoryIcon(e.target.value)}
              className="w-full h-11 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
            >
              {CATEGORY_ICON_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
