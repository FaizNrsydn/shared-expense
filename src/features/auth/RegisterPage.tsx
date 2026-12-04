import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, MailCheck } from 'lucide-react';
import brandIcon from '@/assets/brand-icon.png';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { getSafeRedirectPath } from '@/utils/navigation';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const registerSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Nama tampilan minimal 2 karakter')
      .max(100, 'Nama tampilan maksimal 100 karakter'),
    email: z.string().trim().email('Masukkan alamat email yang valid'),
    password: z.string().min(6, 'Password minimal 6 karakter'),
    confirmPassword: z.string().min(6, 'Konfirmasi password wajib diisi'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Konfirmasi password tidak cocok',
    path: ['confirmPassword'],
  });

type RegisterFormValues = z.infer<typeof registerSchema>;

export function RegisterPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect');
  const [serverError, setServerError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<
    string | null
  >(null);
  const [isResending, setIsResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
  });

  const safeRedirectPath = getSafeRedirectPath(redirectTarget);

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);
    if (!isSupabaseConfigured) {
      setServerError(
        'Konfigurasi Supabase belum diisi. Lengkapi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY pada .env.local.',
      );
      return;
    }

    const emailRedirectTo = `${window.location.origin}${safeRedirectPath}`;

    const { data, error } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        data: {
          display_name: values.displayName,
        },
        emailRedirectTo,
      },
    });

    if (error) {
      setServerError(error.message);
      return;
    }

    if (data.session) {
      navigate(safeRedirectPath, { replace: true });
      return;
    }

    setPendingVerificationEmail(values.email);
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationEmail) return;
    setIsResending(true);
    setResendMessage(null);
    setServerError(null);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: pendingVerificationEmail,
        options: {
          emailRedirectTo: `${window.location.origin}${safeRedirectPath}`,
        },
      });
      if (error) {
        setServerError(error.message);
      } else {
        setResendMessage('Email verifikasi telah dikirim ulang.');
      }
    } finally {
      setIsResending(false);
    }
  };

  const safeRedirectParam = redirectTarget
    ? getSafeRedirectPath(redirectTarget, '')
    : '';
  const loginHref = safeRedirectParam
    ? `/login?redirect=${encodeURIComponent(safeRedirectParam)}`
    : '/login';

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
            Buat Akun Baru
          </h1>
          <p className="text-sm text-[#929EAD]">
            Daftar untuk mulai mengelola pengeluaran bersama.
          </p>
        </div>

        <Card className="p-6">
          {pendingVerificationEmail ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#22C58B]/15 border border-[#22C58B]/30 text-[#22C58B]">
                <MailCheck className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold text-[#F3F6FA]">
                Verifikasi Email Anda
              </h2>
              <p className="text-sm text-[#929EAD]">
                Kami telah mengirim tautan verifikasi ke{' '}
                <span className="font-medium text-[#F3F6FA]">
                  {pendingVerificationEmail}
                </span>
                . Klik tautan tersebut untuk mengaktifkan akun Anda.
              </p>
              {resendMessage && (
                <p className="text-xs text-[#22C58B]">{resendMessage}</p>
              )}
              {serverError && (
                <p className="text-xs text-[#F16B75]">{serverError}</p>
              )}
              <div className="space-y-2.5 pt-2">
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={handleResendVerification}
                  isLoading={isResending}
                >
                  Kirim Ulang Email Verifikasi
                </Button>
                <Link to={loginHref} className="block">
                  <Button variant="ghost" className="w-full">
                    Kembali ke Halaman Login
                  </Button>
                </Link>
              </div>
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
                  label="Nama Tampilan"
                  type="text"
                  autoComplete="name"
                  placeholder="Contoh: Andi"
                  error={errors.displayName?.message}
                  {...register('displayName')}
                />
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
                  autoComplete="new-password"
                  placeholder="Minimal 6 karakter"
                  error={errors.password?.message}
                  {...register('password')}
                />
                <Input
                  label="Konfirmasi Password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Ulangi password"
                  error={errors.confirmPassword?.message}
                  {...register('confirmPassword')}
                />

                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  isLoading={isSubmitting}
                >
                  Daftar
                </Button>
              </form>

              <p className="mt-5 text-center text-xs text-[#929EAD]">
                Sudah punya akun?{' '}
                <Link
                  to={loginHref}
                  className="font-medium text-[#22C58B] hover:underline"
                >
                  Masuk di sini
                </Link>
              </p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
