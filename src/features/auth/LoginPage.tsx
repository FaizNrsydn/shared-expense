import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle } from 'lucide-react';
import brandIcon from '@/assets/brand-icon.png';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { getSafeRedirectPath } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const loginSchema = z.object({
  email: z.string().trim().email('Masukkan alamat email yang valid'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect');
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    if (!isSupabaseConfigured) {
      setServerError(
        'Konfigurasi Supabase belum diisi. Lengkapi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY pada .env.local.',
      );
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: values.email,
      password: values.password,
    });

    if (error) {
      setServerError(error.message);
      return;
    }

    navigate(getSafeRedirectPath(redirectTarget), { replace: true });
  };

  const safeRedirect = redirectTarget
    ? getSafeRedirectPath(redirectTarget, '')
    : '';
  const registerHref = safeRedirect
    ? `/register?redirect=${encodeURIComponent(safeRedirect)}`
    : '/register';

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <img
            src={brandIcon}
            alt="Shared Expense"
            className="h-12 w-12 rounded-2xl border border-[#22C58B]/30 object-cover"
          />
          <h1 className="text-2xl font-semibold text-[#F3F6FA]">
            Masuk ke Shared Expense
          </h1>
          <p className="text-sm text-[#929EAD]">
            Catat pengeluaran berdua, saldo terhitung otomatis.
          </p>
        </div>

        <Card className="p-6">
          {!isSupabaseConfigured && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#F4B860]/40 bg-[#F4B860]/10 p-3 text-xs text-[#F4B860]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Environment variable Supabase belum dikonfigurasi. Salin{' '}
                <code>.env.example</code> menjadi <code>.env.local</code>.
              </span>
            </div>
          )}

          {serverError && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3 text-xs text-[#F16B75]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="nama@email.com"
              error={errors.email?.message}
              {...register('email')}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              error={errors.password?.message}
              {...register('password')}
            />

            <div className="flex justify-end">
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-[#22C58B] hover:underline"
              >
                Lupa password?
              </Link>
            </div>

            <Button
              type="submit"
              size="lg"
              className="w-full"
              isLoading={isSubmitting}
            >
              Masuk
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-[#929EAD]">
            Belum punya akun?{' '}
            <Link
              to={registerHref}
              className="font-medium text-[#22C58B] hover:underline"
            >
              Daftar sekarang
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
