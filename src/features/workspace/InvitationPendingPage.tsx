import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Check,
  Copy,
  Link2,
  LogOut,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '@/features/auth/useAuth';
import { useWorkspace } from './useWorkspace';
import {
  createSpaceInvitation,
  fetchLatestPendingInvitation,
} from './workspaceService';
import { useToast } from '@/components/ui/Toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

const inviteSchema = z.object({
  invitedEmail: z
    .string()
    .trim()
    .email('Format email tidak valid')
    .optional()
    .or(z.literal('')),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

export function InvitationPendingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { signOut } = useAuth();
  const { data: workspace, refetch: refetchWorkspace, isFetching } = useWorkspace();
  const { showToast } = useToast();

  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [generatedExpiresAt, setGeneratedExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const spaceId = workspace?.space.id;

  const { data: pendingInvite } = useQuery({
    queryKey: ['pending-invitation', spaceId ?? null],
    queryFn: () => fetchLatestPendingInvitation(spaceId!),
    enabled: Boolean(spaceId),
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { invitedEmail: '' },
  });

  const inviteUrl = generatedToken
    ? `${window.location.origin}/invite/${generatedToken}`
    : null;

  const onGenerateInvite = async (values: InviteFormValues) => {
    if (!spaceId) return;
    setServerError(null);
    setCopied(false);
    try {
      const created = await createSpaceInvitation(spaceId, values.invitedEmail);
      setGeneratedToken(created.raw_token);
      setGeneratedExpiresAt(created.expires_at);
      await queryClient.invalidateQueries({
        queryKey: ['pending-invitation', spaceId],
      });
      showToast('Tautan undangan baru berhasil dibuat.', 'success');
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : 'Gagal membuat undangan.',
      );
    }
  };

  const handleCopyLink = async () => {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    showToast('Tautan undangan disalin ke clipboard.', 'success');
    window.setTimeout(() => setCopied(false), 2500);
  };

  const handleCheckStatus = async () => {
    const result = await refetchWorkspace();
    if (result.data?.isReady) {
      navigate('/dashboard', { replace: true });
    } else {
      showToast('Partner belum bergabung. Bagikan tautan undangan kepada partner Anda.', 'info');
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
          <Badge variant="warning">Menunggu Anggota Ke-2 (1/2)</Badge>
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
              <UserPlus className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-semibold text-[#F3F6FA]">
              Undang Partner ke {workspace?.space.name}
            </h1>
            <p className="text-sm text-[#929EAD]">
              Workspace memerlukan tepat 2 anggota aktif sebelum pencatatan
              pengeluaran dimulai. Tautan undangan hanya berlaku 1 kali pakai
              selama 7 hari.
            </p>
          </div>

          {serverError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3 text-xs text-[#F16B75]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{serverError}</span>
            </div>
          )}

          {inviteUrl ? (
            <div className="rounded-xl bg-[#111821] border border-[#22C58B]/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#22C58B] flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5" />
                  Tautan Undangan Siap Dibagikan
                </span>
                {generatedExpiresAt && (
                  <span className="text-[11px] text-[#929EAD]">
                    Berlaku 7 hari
                  </span>
                )}
              </div>
              <div className="rounded-lg bg-[#0B0F14] border border-[#263241] p-2.5 text-xs text-[#F3F6FA] break-all select-all">
                {inviteUrl}
              </div>
              <Button
                type="button"
                variant="primary"
                className="w-full"
                onClick={handleCopyLink}
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    Salin Tautan Undangan
                  </>
                )}
              </Button>
            </div>
          ) : pendingInvite ? (
            <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 text-xs text-[#929EAD] space-y-1">
              <p className="font-medium text-[#F3F6FA]">
                Undangan aktif sudah pernah dibuat
              </p>
              <p>
                Untuk keamanan, tautan asli tidak disimpan di database. Jika
                Anda belum sempat menyalin tautannya, buat tautan undangan baru
                di bawah ini (tautan lama otomatis dinonaktifkan).
              </p>
            </div>
          ) : null}

          <form onSubmit={handleSubmit(onGenerateInvite)} className="space-y-4">
            <Input
              label="Batasi ke Email Partner (Opsional)"
              type="email"
              placeholder="partner@email.com (kosongkan jika bebas)"
              hint="Jika diisi, hanya akun dengan email tersebut yang dapat menerima undangan."
              error={errors.invitedEmail?.message}
              {...register('invitedEmail')}
            />
            <Button
              type="submit"
              variant={inviteUrl ? 'secondary' : 'primary'}
              size="lg"
              className="w-full"
              isLoading={isSubmitting}
            >
              {inviteUrl || pendingInvite
                ? 'Buat Tautan Undangan Baru'
                : 'Buat Tautan Undangan'}
            </Button>
          </form>

          <div className="pt-2 border-t border-[#263241] flex flex-col sm:flex-row gap-2.5 items-center justify-between">
            <span className="text-xs text-[#929EAD]">
              Partner sudah klik tautan undangan?
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleCheckStatus}
              isLoading={isFetching}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Cek Status Anggota
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
