import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, LockKeyhole } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from './useAuth';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const resetSchema = z
  .object({
    password: z.string().min(6, 'Password baru minimal 6 karakter'),
    confirmPassword: z.string().min(6, 'Konfirmasi password wajib diisi'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Konfirmasi password tidak cocok',
    path: ['confirmPassword'],
  });

type ResetFormValues = z.infer<typeof resetSchema>;

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { session, isLoading, clearPasswordRecovery } = useAuth();
  const { showToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({
    resolver: zodResolver(resetSchema),
  });

  const onSubmit = async (values: ResetFormValues) => {
    setServerError(null);
    const { error } = await supabase.auth.updateUser({
      password: values.password,
    });

    if (error) {
      setServerError(error.message);
      return;
    }

    clearPasswordRecovery();
    showToast('Password berhasil diperbarui.', 'success');
    navigate('/dashboard', { replace: true });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center p-4">
        <Card className="w-full max-w-md p-6 text-center text-sm text-[#929EAD]">
          Memverifikasi sesi pemulihan password...
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B2632] border border-[#263241] text-[#22C58B]">
            <LockKeyhole className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold text-[#F3F6FA]">
            Atur Password Baru
          </h1>
        </div>

        <Card className="p-6">
          {!session ? (
            <div className="space-y-4 text-center">
              <p className="text-sm text-[#929EAD]">
                Tautan pemulihan tidak valid atau sudah kedaluwarsa. Silakan
                minta tautan reset baru.
              </p>
              <Link to="/forgot-password" className="block">
                <Button className="w-full">Minta Tautan Baru</Button>
              </Link>
            </div>
          ) : (
            <>
              {serverError && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3 text-xs text-[#F16B75]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{serverError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Input
                  label="Password Baru"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimal 6 karakter"
                  error={errors.password?.message}
                  {...register('password')}
                />
                <Input
                  label="Konfirmasi Password Baru"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Ulangi password baru"
                  error={errors.confirmPassword?.message}
                  {...register('confirmPassword')}
                />
                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  isLoading={isSubmitting}
                >
                  Simpan Password Baru
                </Button>
              </form>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
