import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { useWorkspaceRealtimeStatus } from './WorkspaceRealtimeProvider';
import type { BalanceSummary } from '@/types/domain';
import { formatIDR } from '@/utils/currency';

interface BalanceHeroCardProps {
  summary: BalanceSummary | null;
  partnerName: string;
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  actionSlot?: ReactNode;
}

function RealtimeStatusPill() {
  const { isRealtimeManaged, isRealtimeConnected, status } =
    useWorkspaceRealtimeStatus();

  if (!isRealtimeManaged) {
    return null;
  }

  if (isRealtimeConnected) {
    return (
      <span
        data-testid="realtime-status-pill"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#22C58B]/25 bg-[#22C58B]/10 px-2.5 py-1 text-[11px] font-medium text-[#22C58B]"
      >
        <Wifi className="h-3 w-3" />
        <span>Realtime Aktif</span>
      </span>
    );
  }

  const label =
    status === 'CONNECTING' ? 'Menyambungkan...' : 'Sinkronisasi Fallback';

  return (
    <span
      data-testid="realtime-status-pill"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#F4B860]/30 bg-[#F4B860]/10 px-2.5 py-1 text-[11px] font-medium text-[#F4B860]"
    >
      <WifiOff className="h-3 w-3" />
      <span>{label}</span>
    </span>
  );
}

export function BalanceHeroCard({
  summary,
  partnerName,
  isLoading,
  error,
  onRetry,
  actionSlot,
}: BalanceHeroCardProps) {
  if (isLoading) {
    return (
      <Card
        data-testid="balance-hero-loading"
        className="p-6 sm:p-7 space-y-4"
        elevated
      >
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-6 w-28 rounded-full" />
        </div>
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </Card>
    );
  }

  if (error || !summary) {
    return (
      <Card
        data-testid="balance-hero-error"
        className="p-6 sm:p-7 border-[#F16B75]/30 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#F3F6FA]">
                Gagal Memuat Net Balance
              </h2>
              <p className="text-xs sm:text-sm text-[#929EAD]">
                {error?.message ??
                  'Data saldo bersih belum tersedia. Silakan muat ulang.'}
              </p>
            </div>
          </div>
          <RealtimeStatusPill />
        </div>
        <div>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Coba Lagi</span>
          </Button>
        </div>
      </Card>
    );
  }

  const config =
    summary.status === 'YOU_ARE_OWED'
      ? {
          statusLabel: 'YOU ARE OWED',
          badgeVariant: 'green' as const,
          amountColor: 'text-[#22C58B]',
          cardAccent: 'border-[#22C58B]/30',
          iconBg: 'bg-[#22C58B]/15 text-[#22C58B]',
          icon: <ArrowDownLeft className="h-5 w-5" />,
          description: `${partnerName} perlu membayar ${formatIDR(summary.amount)} kepada Anda.`,
        }
      : summary.status === 'YOU_OWE'
        ? {
            statusLabel: 'YOU OWE',
            badgeVariant: 'red' as const,
            amountColor: 'text-[#F16B75]',
            cardAccent: 'border-[#F16B75]/30',
            iconBg: 'bg-[#F16B75]/15 text-[#F16B75]',
            icon: <ArrowUpRight className="h-5 w-5" />,
            description: `Anda perlu membayar ${formatIDR(summary.amount)} kepada ${partnerName}.`,
          }
        : {
            statusLabel: 'ALL SETTLED',
            badgeVariant: 'green' as const,
            amountColor: 'text-[#F3F6FA]',
            cardAccent: 'border-[#263241]',
            iconBg: 'bg-[#22C58B]/15 text-[#22C58B]',
            icon: <CheckCircle2 className="h-5 w-5" />,
            description: `Saldo Anda dan ${partnerName} sudah impas.`,
          };

  return (
    <Card
      data-testid="balance-hero-card"
      elevated
      className={[
        'p-6 sm:p-7 shadow-[0_12px_32px_rgba(0,0,0,0.28)] space-y-5',
        config.cardAccent,
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={[
              'flex h-9 w-9 items-center justify-center rounded-xl',
              config.iconBg,
            ].join(' ')}
          >
            {config.icon}
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-[#929EAD]">
              Net Balance Saat Ini
            </p>
            <Badge variant={config.badgeVariant} className="mt-1">
              {config.statusLabel}
            </Badge>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <RealtimeStatusPill />
          {actionSlot}
        </div>
      </div>

      <div className="space-y-1.5">
        <p
          data-testid="hero-balance-amount"
          className={[
            'text-3xl sm:text-4xl font-semibold tracking-tight tabular-nums',
            config.amountColor,
          ].join(' ')}
        >
          {formatIDR(summary.amount)}
        </p>
        <p className="text-sm text-[#929EAD]">{config.description}</p>
      </div>
    </Card>
  );
}
