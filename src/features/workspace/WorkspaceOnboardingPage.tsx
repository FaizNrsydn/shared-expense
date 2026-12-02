import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, LogOut, Users } from 'lucide-react';
import { useAuth } from '@/features/auth/useAuth';
import { createSharedSpace } from './workspaceService';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const createSpaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Nama workspace minimal 2 karakter')
    .max(100, 'Nama workspace maksimal 100 karakter'),
});

type CreateSpaceFormValues = z.infer<typeof createSpaceSchema>;

export function WorkspaceOnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, signOut } = useAuth();
  const { showToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateSpaceFormValues>({
    resolver: zodResolver(createSpaceSchema),
  });

  const onSubmit = async (values: CreateSpaceFormValues) => {
    setServerError(null);
    try {
      await createSharedSpace(values.name);
      await queryClient.resetQueries({ queryKey: ['workspace'] });
      showToast('Workspace berhasil dibuat. Undang partner Anda sekarang.', 'success');
      navigate('/invite-partner', { replace: true });
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : 'Gagal membuat workspace.',
      );
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center justify-between">
          <div className="text-xs text-[#929EAD] truncate">
            Masuk sebagai <span className="text-[#F3F6FA]">{user?.email}</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            isLoading={isLoggingOut}
          >
            <LogOut className="h-4 w-4" />
            Logout
          </Button>
        </div>

        <Card className="p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#22C58B]/15 border border-[#22C58B]/30 text-[#22C58B]">
              <Users className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-semibold text-[#F3F6FA]">
              Buat Shared Workspace
            </h1>
            <p className="text-sm text-[#929EAD]">
              Buat satu ruang keuangan bersama untuk Anda dan satu partner.
              Setelah dibuat, Anda akan mendapatkan tautan undangan khusus
              untuk orang kedua.
            </p>
          </div>

          {serverError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3 text-xs text-[#F16B75]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Input
              label="Nama Workspace"
              placeholder="Contoh: Pengeluaran Rumah / Liburan Bali"
              hint="Mata uang default: IDR (Rupiah). Maksimal 2 anggota aktif."
              error={errors.name?.message}
              {...register('name')}
            />
            <Button
              type="submit"
              size="lg"
              className="w-full"
              isLoading={isSubmitting}
            >
              Buat Workspace &amp; Lanjutkan
            </Button>
          </form>

          <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 text-xs text-[#929EAD] space-y-1">
            <p className="font-medium text-[#F3F6FA]">
              Sudah menerima tautan undangan dari partner?
            </p>
            <p>
              Buka tautan undangan (<code>/invite/...</code>) yang dibagikan
              partner Anda agar langsung bergabung ke workspace miliknya.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
