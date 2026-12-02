import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, CheckCircle2, KeyRound } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const forgotSchema = z.object({
  email: z.string().trim().email('Masukkan alamat email yang valid'),
});

type ForgotFormValues = z.infer<typeof forgotSchema>;

export function ForgotPasswordPage() {
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSent, setIsSent] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotFormValues>({
    resolver: zodResolver(forgotSchema),
  });

  const onSubmit = async (values: ForgotFormValues) => {
    setServerError(null);
    if (!isSupabaseConfigured) {
      setServerError('Konfigurasi Supabase belum diisi.');
      return;
    }

    const { error } = await supabase.auth.resetPasswordForEmail(values.email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });

    if (error) {
      setServerError(error.message);
      return;
    }

    setIsSent(true);
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B2632] border border-[#263241] text-[#22C58B]">
            <KeyRound className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-semibold text-[#F3F6FA]">
            Reset Password
          </h1>
          <p className="text-sm text-[#929EAD]">
            Masukkan email terdaftar untuk menerima tautan pemulihan password.
          </p>
        </div>

        <Card className="p-6">
          {isSent ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#22C58B]/15 text-[#22C58B]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-[#F3F6FA]">
                Tautan Reset Terkirim
              </h2>
              <p className="text-sm text-[#929EAD]">
                Periksa kotak masuk email Anda dan klik tautan pemulihan untuk
                membuat password baru.
              </p>
              <Link to="/login" className="block pt-2">
                <Button variant="secondary" className="w-full">
                  Kembali ke Login
                </Button>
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
                  label="Email Terdaftar"
                  type="email"
                  autoComplete="email"
                  placeholder="nama@email.com"
                  error={errors.email?.message}
                  {...register('email')}
                />
                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  isLoading={isSubmitting}
                >
                  Kirim Tautan Reset
                </Button>
              </form>

              <p className="mt-5 text-center text-xs text-[#929EAD]">
                Ingat password Anda?{' '}
                <Link
                  to="/login"
                  className="font-medium text-[#22C58B] hover:underline"
                >
                  Kembali masuk
                </Link>
              </p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
