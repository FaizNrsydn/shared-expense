import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useAuth } from '@/features/auth/useAuth';
import {
  acceptSpaceInvitation,
  previewSpaceInvitation,
} from './workspaceService';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';

export function AcceptInvitePage() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, isLoading: authLoading } = useAuth();
  const { showToast } = useToast();

  const [isAccepting, setIsAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const {
    data: preview,
    isLoading: previewLoading,
    error: previewError,
    refetch,
  } = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => previewSpaceInvitation(token),
    enabled: Boolean(token),
  });

  const redirectParam = encodeURIComponent(`/invite/${token}`);

  const handleAccept = async () => {
    setAcceptError(null);
    setIsAccepting(true);
    try {
      await acceptSpaceInvitation(token);
      await queryClient.resetQueries({ queryKey: ['workspace'] });
      showToast('Berhasil bergabung ke shared workspace!', 'success');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setAcceptError(
        err instanceof Error ? err.message : 'Gagal menerima undangan.',
      );
    } finally {
      setIsAccepting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <Card className="p-6 sm:p-8 space-y-5">
          {previewLoading || authLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-12 w-12 rounded-2xl" />
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
          ) : previewError ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F16B75]/15 text-[#F16B75]">
                <AlertCircle className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-semibold text-[#F3F6FA]">
                Gagal Memuat Undangan
              </h1>
              <p className="text-sm text-[#929EAD]">
                {previewError instanceof Error
                  ? previewError.message
                  : 'Terjadi kesalahan saat memeriksa tautan undangan.'}
              </p>
              <Button variant="secondary" onClick={() => refetch()}>
                Coba Lagi
              </Button>
            </div>
          ) : !preview || preview.status === 'invalid' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F16B75]/15 text-[#F16B75]">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-semibold text-[#F3F6FA]">
                Undangan Tidak Valid
              </h1>
              <p className="text-sm text-[#929EAD]">
                Tautan undangan ini tidak ditemukan atau formatnya salah. Minta
                partner Anda untuk mengirim tautan terbaru.
              </p>
              <Link to="/login" className="block">
                <Button variant="secondary" className="w-full">
                  Ke Halaman Login
                </Button>
              </Link>
            </div>
          ) : preview.status === 'expired' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4B860]/15 text-[#F4B860]">
                <Clock className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-semibold text-[#F3F6FA]">
                Undangan Kedaluwarsa
              </h1>
              <p className="text-sm text-[#929EAD]">
                Tautan undangan untuk{' '}
                <span className="text-[#F3F6FA] font-medium">
                  {preview.space_name}
                </span>{' '}
                telah melewati batas waktu. Minta pemilik workspace membuat
                tautan baru.
              </p>
            </div>
          ) : preview.status === 'used' || preview.status === 'workspace_full' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1B2632] border border-[#263241] text-[#929EAD]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h1 className="text-xl font-semibold text-[#F3F6FA]">
                {preview.status === 'used'
                  ? 'Undangan Sudah Digunakan'
                  : 'Workspace Sudah Penuh'}
              </h1>
              <p className="text-sm text-[#929EAD]">
                Workspace{' '}
                <span className="text-[#F3F6FA] font-medium">
                  {preview.space_name}
                </span>{' '}
                sudah memiliki 2 anggota aktif atau tautan ini telah dipakai.
              </p>
              <Link to="/dashboard" className="block">
                <Button variant="secondary" className="w-full">
                  Buka Aplikasi
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#22C58B]/15 border border-[#22C58B]/30 text-[#22C58B]">
                  <Users className="h-6 w-6" />
                </div>
                <h1 className="text-2xl font-semibold text-[#F3F6FA]">
                  Undangan Shared Workspace
                </h1>
                <p className="text-sm text-[#929EAD]">
                  <span className="font-medium text-[#F3F6FA]">
                    {preview.owner_display_name || 'Pemilik workspace'}
                  </span>{' '}
                  mengundang Anda untuk bergabung ke{' '}
                  <span className="font-medium text-[#22C58B]">
                    {preview.space_name}
                  </span>
                  .
                </p>
              </div>

              {preview.requires_email_match && (
                <div className="rounded-xl bg-[#111821] border border-[#263241] p-3 text-xs text-[#929EAD]">
                  Undangan ini dibatasi untuk email tertentu. Pastikan Anda
                  masuk dengan alamat email yang diundang.
                </div>
              )}

              {acceptError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3 text-xs text-[#F16B75]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{acceptError}</span>
                </div>
              )}

              {user ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-[#111821] border border-[#263241] p-3 text-xs text-[#929EAD]">
                    Masuk sebagai{' '}
                    <span className="font-medium text-[#F3F6FA]">
                      {user.email}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="lg"
                    className="w-full"
                    onClick={handleAccept}
                    isLoading={isAccepting}
                  >
                    Terima Undangan &amp; Gabung
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <Link to={`/register?redirect=${redirectParam}`} className="block">
                    <Button size="lg" className="w-full">
                      Daftar Akun Baru &amp; Gabung
                    </Button>
                  </Link>
                  <Link to={`/login?redirect=${redirectParam}`} className="block">
                    <Button variant="secondary" size="lg" className="w-full">
                      Sudah Punya Akun? Masuk
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
