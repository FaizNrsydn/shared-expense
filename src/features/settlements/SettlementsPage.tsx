import { useMemo, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  HandCoins,
  History,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { BalanceHeroCard } from '@/features/split-bill/BalanceHeroCard';
import { useNetBalance } from '@/features/split-bill/useNetBalance';
import type { SettlementRow } from '@/types/database';
import type { BalanceSummary, WorkspaceContextData } from '@/types/domain';
import {
  formatIDR,
  formatIDRInputDigits,
  parseIDRInput,
} from '@/utils/currency';
import { formatJakartaDateTime, getTodayJakartaDate } from '@/utils/date';
import {
  calculateRemainingDebt,
  getBalanceSummary,
  safeSubtract,
  validateSettlement,
} from '@/utils/finance';
import {
  useCreateSettlement,
  useReverseSettlement,
  useSettlements,
} from './useSettlements';

interface PendingConfirmPayload {
  from_user_id: string;
  to_user_id: string;
  amount: number;
  settled_at: string;
  note: string | null;
}

function buildStableSettledAtIso(dateStr: string): string {
  const match = /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim());
  const normalizedDate = match ? dateStr.trim() : getTodayJakartaDate();
  return `${normalizedDate}T12:00:00+07:00`;
}

export function SettlementsPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const currentUserId = workspace.currentUserMember.user_id;
  const partnerMember =
    workspace.partnerMember ??
    workspace.members.find((m) => m.user_id !== currentUserId) ??
    null;
  const partnerName = partnerMember?.display_name ?? 'Partner';

  const memberNameMap = useMemo(
    () => new Map(workspace.members.map((m) => [m.user_id, m.display_name])),
    [workspace.members],
  );
  const memberIds = useMemo(
    () => workspace.members.map((m) => m.user_id),
    [workspace.members],
  );

  const { showToast } = useToast();

  const {
    data: balances,
    isLoading: isBalanceLoading,
    error: balanceError,
    refetch: refetchBalance,
  } = useNetBalance(workspace.space.id);

  const {
    data: settlements,
    isLoading: isSettlementsLoading,
    error: settlementsError,
    refetch: refetchSettlements,
  } = useSettlements(workspace.space.id, currentUserId);

  const createMutation = useCreateSettlement(workspace.space.id, {
    balances,
    memberIds,
    userId: currentUserId,
  });
  const reverseMutation = useReverseSettlement(workspace.space.id);

  const [amountInput, setAmountInput] = useState('');
  const [settledDateInput, setSettledDateInput] = useState(() =>
    getTodayJakartaDate(),
  );
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmPayload, setConfirmPayload] =
    useState<PendingConfirmPayload | null>(null);
  const [submitModalError, setSubmitModalError] = useState<string | null>(null);

  const [reversalTarget, setReversalTarget] = useState<SettlementRow | null>(
    null,
  );
  const [reversalReason, setReversalReason] = useState('');
  const [reversalError, setReversalError] = useState<string | null>(null);

  const balanceEvaluation = useMemo<{
    summary: BalanceSummary | null;
    error: Error | null;
  }>(() => {
    if (balanceError) {
      return {
        summary: null,
        error:
          balanceError instanceof Error
            ? balanceError
            : new Error('Gagal memuat saldo workspace.'),
      };
    }
    if (!balances) {
      return { summary: null, error: null };
    }
    try {
      return {
        summary: getBalanceSummary(currentUserId, balances),
        error: null,
      };
    } catch (err) {
      return {
        summary: null,
        error:
          err instanceof Error
            ? err
            : new Error('Data saldo workspace tidak valid.'),
      };
    }
  }, [balanceError, balances, currentUserId]);

  const debtPosition = useMemo(() => {
    if (!balances || balanceEvaluation.error) {
      return {
        debtor: null,
        creditor: null,
        outstandingDebt: 0,
      };
    }
    const debtor = balances.find((b) => b.net_balance < 0) ?? null;
    const creditor = balances.find((b) => b.net_balance > 0) ?? null;
    const outstandingDebt = debtor
      ? calculateRemainingDebt(debtor.net_balance)
      : 0;
    return { debtor, creditor, outstandingDebt };
  }, [balanceEvaluation.error, balances]);

  const activeSettlementCount = useMemo(
    () => (settlements ?? []).filter((s) => s.status === 'active').length,
    [settlements],
  );

  const debtStatusBadge = useMemo(() => {
    if (debtPosition.outstandingDebt === 0) {
      return { label: 'Settled', variant: 'green' as const };
    }
    if (activeSettlementCount > 0) {
      return { label: 'Partially Paid', variant: 'warning' as const };
    }
    return { label: 'Unpaid', variant: 'red' as const };
  }, [activeSettlementCount, debtPosition.outstandingDebt]);

  const parsedAmount = useMemo(() => parseIDRInput(amountInput), [amountInput]);

  const liveValidationError = useMemo(() => {
    if (
      !balances ||
      !debtPosition.debtor ||
      !debtPosition.creditor ||
      amountInput.trim().length === 0
    ) {
      return null;
    }
    if (parsedAmount === null) {
      return 'Masukkan nominal bulat Rupiah yang valid.';
    }
    return validateSettlement(
      parsedAmount,
      debtPosition.debtor.user_id,
      debtPosition.creditor.user_id,
      balances,
    );
  }, [amountInput, balances, debtPosition.creditor, debtPosition.debtor, parsedAmount]);

  const previewRemainingDebt = useMemo(() => {
    if (
      debtPosition.outstandingDebt <= 0 ||
      parsedAmount === null ||
      parsedAmount <= 0 ||
      parsedAmount > debtPosition.outstandingDebt
    ) {
      return null;
    }
    try {
      return safeSubtract(
        debtPosition.outstandingDebt,
        parsedAmount,
        'remaining debt preview',
      );
    } catch {
      return null;
    }
  }, [debtPosition.outstandingDebt, parsedAmount]);

  const handleAmountChange = (rawValue: string) => {
    setFormError(null);
    createMutation.resetIdempotencyState();
    setAmountInput(formatIDRInputDigits(rawValue));
  };

  const handleSelectFullSettlement = () => {
    if (debtPosition.outstandingDebt <= 0) return;
    setFormError(null);
    createMutation.resetIdempotencyState();
    setAmountInput(formatIDRInputDigits(String(debtPosition.outstandingDebt)));
  };

  const handleOpenConfirm = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitModalError(null);

    if (!balances || !debtPosition.debtor || !debtPosition.creditor) {
      setFormError('Saldo workspace belum siap atau sudah impas.');
      return;
    }

    if (parsedAmount === null) {
      setFormError('Nominal settlement wajib diisi dengan bilangan bulat Rupiah.');
      return;
    }

    const validationErr = validateSettlement(
      parsedAmount,
      debtPosition.debtor.user_id,
      debtPosition.creditor.user_id,
      balances,
    );
    if (validationErr) {
      setFormError(validationErr);
      return;
    }

    const trimmedNote = noteInput.trim();
    if (trimmedNote.length > 500) {
      setFormError('Catatan maksimal 500 karakter.');
      return;
    }

    setConfirmPayload({
      from_user_id: debtPosition.debtor.user_id,
      to_user_id: debtPosition.creditor.user_id,
      amount: parsedAmount,
      settled_at: buildStableSettledAtIso(settledDateInput),
      note: trimmedNote.length > 0 ? trimmedNote : null,
    });
  };

  const handleConfirmSettlement = async () => {
    if (!confirmPayload || createMutation.isPending) return;
    setSubmitModalError(null);

    try {
      await createMutation.mutateAsync(confirmPayload);
      const isRetry = createMutation.getWasIdempotentRetry();
      showToast(
        isRetry
          ? 'Transaksi settlement sudah tercatat sebelumnya.'
          : 'Settlement berhasil dicatat.',
        isRetry ? 'info' : 'success',
      );
      setConfirmPayload(null);
      setAmountInput('');
      setNoteInput('');
      setSettledDateInput(getTodayJakartaDate());
    } catch (err) {
      setSubmitModalError(
        err instanceof Error
          ? err.message
          : 'Gagal mencatat settlement. Silakan coba lagi.',
      );
    }
  };

  const handleCloseConfirmModal = () => {
    if (createMutation.isPending) return;
    setConfirmPayload(null);
    setSubmitModalError(null);
  };

  const handleOpenReversalModal = (item: SettlementRow) => {
    setReversalTarget(item);
    setReversalReason('');
    setReversalError(null);
  };

  const handleCloseReversalModal = () => {
    if (reverseMutation.isPending) return;
    setReversalTarget(null);
    setReversalReason('');
    setReversalError(null);
  };

  const handleConfirmReversal = async () => {
    if (!reversalTarget || reverseMutation.isPending) return;
    const cleanReason = reversalReason.trim();
    if (cleanReason.length === 0) {
      setReversalError('Alasan pembatalan settlement wajib diisi.');
      return;
    }
    if (cleanReason.length > 500) {
      setReversalError('Alasan pembatalan maksimal 500 karakter.');
      return;
    }

    setReversalError(null);
    try {
      await reverseMutation.mutateAsync({
        settlement_id: reversalTarget.id,
        reason: cleanReason,
      });
      showToast(
        'Settlement berhasil dibatalkan dan saldo diperbarui.',
        'success',
      );
      setReversalTarget(null);
      setReversalReason('');
    } catch (err) {
      setReversalError(
        err instanceof Error
          ? err.message
          : 'Gagal membatalkan settlement. Silakan coba lagi.',
      );
    }
  };

  return (
    <AppShell
      title="Settlements"
      subtitle={`Pencatatan pelunasan utang & riwayat transfer • ${workspace.space.name}`}
      workspace={workspace}
    >
      <div className="space-y-6">
        <BalanceHeroCard
          summary={balanceEvaluation.summary}
          partnerName={partnerName}
          isLoading={isBalanceLoading}
          error={balanceEvaluation.error}
          onRetry={() => void refetchBalance()}
          actionSlot={
            !isBalanceLoading && !balanceEvaluation.error ? (
              <Badge variant={debtStatusBadge.variant}>
                {debtStatusBadge.label}
              </Badge>
            ) : null
          }
        />

        {/* Record Settlement Section */}
        <section aria-label="Catat Pelunasan">
          <Card className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#22C58B]/15 text-[#22C58B]">
                  <HandCoins className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#F3F6FA]">
                    Catat Settlement
                  </h2>
                  <p className="text-xs text-[#929EAD]">
                    Catat hanya ketika benar-benar terjadi transfer pelunasan antaranggota
                  </p>
                </div>
              </div>
              {!isBalanceLoading &&
              !balanceEvaluation.error &&
              debtPosition.outstandingDebt > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleSelectFullSettlement}
                >
                  Lunasi Penuh ({formatIDR(debtPosition.outstandingDebt)})
                </Button>
              ) : null}
            </div>

            {isBalanceLoading ? (
              <div data-testid="settlement-form-loading" className="space-y-3">
                <Skeleton className="h-14 w-full" />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
                <Skeleton className="h-10 w-40" />
              </div>
            ) : balanceEvaluation.error ? (
              <div
                data-testid="settlement-form-error"
                className="rounded-xl bg-[#111821] border border-[#F16B75]/30 p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-[#929EAD]">
                  <AlertCircle className="h-4 w-4 text-[#F16B75] shrink-0" />
                  <span>{balanceEvaluation.error.message}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void refetchBalance()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Coba Lagi</span>
                </Button>
              </div>
            ) : debtPosition.outstandingDebt === 0 ||
              !debtPosition.debtor ||
              !debtPosition.creditor ? (
              <div
                data-testid="settlement-already-settled"
                className="rounded-xl bg-[#111821] border border-[#263241] p-4 flex items-start gap-3"
              >
                <CheckCircle2 className="h-5 w-5 text-[#22C58B] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#F3F6FA]">
                    Tidak ada utang berjalan saat ini
                  </p>
                  <p className="text-xs text-[#929EAD]">
                    Saldo Anda dan {partnerName} sudah seimbang (Rp0). Pencatatan settlement akan otomatis terbuka ketika salah satu pihak memiliki kewajiban membayar.
                  </p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleOpenConfirm} className="space-y-4">
                <div
                  data-testid="settlement-direction-summary"
                  className="rounded-xl bg-[#111821] border border-[#263241] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-[#F16B75]">
                      {debtPosition.debtor.display_name}
                      {debtPosition.debtor.user_id === currentUserId
                        ? ' (Anda)'
                        : ''}
                    </span>
                    <ArrowRight className="h-4 w-4 text-[#929EAD]" />
                    <span className="font-medium text-[#22C58B]">
                      {debtPosition.creditor.display_name}
                      {debtPosition.creditor.user_id === currentUserId
                        ? ' (Anda)'
                        : ''}
                    </span>
                  </div>
                  <div className="text-xs sm:text-sm text-[#929EAD] tabular-nums">
                    Total Utang Berjalan:{' '}
                    <span
                      data-testid="settlement-outstanding-debt"
                      className="font-semibold text-[#F3F6FA]"
                    >
                      {formatIDR(debtPosition.outstandingDebt)}
                    </span>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    id="settlement-amount"
                    label="Nominal Pelunasan (IDR)"
                    inputMode="numeric"
                    placeholder="Contoh: 50.000"
                    value={amountInput}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    error={formError ?? liveValidationError ?? undefined}
                  />

                  <Input
                    id="settlement-date"
                    type="date"
                    label="Tanggal Pembayaran"
                    value={settledDateInput}
                    onChange={(e) => {
                      setFormError(null);
                      createMutation.resetIdempotencyState();
                      setSettledDateInput(e.target.value);
                    }}
                  />
                </div>

                <Input
                  id="settlement-note"
                  label="Catatan (Opsional)"
                  placeholder="Contoh: Transfer BCA"
                  maxLength={500}
                  value={noteInput}
                  onChange={(e) => {
                    setFormError(null);
                    createMutation.resetIdempotencyState();
                    setNoteInput(e.target.value);
                  }}
                />

                {previewRemainingDebt !== null && parsedAmount !== null ? (
                  <div
                    data-testid="settlement-remaining-preview"
                    className="rounded-xl bg-[#111821] border border-[#263241] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-[#929EAD]">
                      Tipe:{' '}
                      <span className="text-[#F3F6FA] font-medium">
                        {previewRemainingDebt === 0
                          ? 'Full Settlement'
                          : 'Partial Settlement'}
                      </span>
                    </span>
                    <span className="text-[#929EAD] tabular-nums">
                      Sisa utang setelah pembayaran:{' '}
                      <span className="font-semibold text-[#22C58B]">
                        {formatIDR(previewRemainingDebt)}
                      </span>
                    </span>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <Button
                    type="submit"
                    disabled={
                      Boolean(liveValidationError) ||
                      createMutation.isPending
                    }
                  >
                    <HandCoins className="h-4 w-4" />
                    <span>Catat Pembayaran</span>
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </section>

        {/* Settlement History Section */}
        <section aria-label="Riwayat Settlement" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#929EAD]" />
              <div>
                <h2 className="text-base font-semibold text-[#F3F6FA]">
                  Settlement History
                </h2>
                <p className="text-xs text-[#929EAD]">
                  Seluruh transaksi pelunasan aktif dan yang dibatalkan (reversed)
                </p>
              </div>
            </div>
            {!isSettlementsLoading && !settlementsError ? (
              <Badge variant="neutral">
                {(settlements ?? []).length} Riwayat
              </Badge>
            ) : null}
          </div>

          {isSettlementsLoading ? (
            <div data-testid="settlement-history-loading" className="space-y-2.5">
              {[1, 2].map((idx) => (
                <Card key={idx} className="p-4 space-y-2.5">
                  <div className="flex justify-between">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-5 w-24" />
                  </div>
                  <Skeleton className="h-4 w-64" />
                </Card>
              ))}
            </div>
          ) : settlementsError ? (
            <Card
              data-testid="settlement-history-error"
              className="p-6 text-center space-y-3 border-[#F16B75]/30"
            >
              <AlertCircle className="mx-auto h-6 w-6 text-[#F16B75]" />
              <p className="text-sm text-[#F3F6FA]">
                Gagal memuat riwayat settlement.
              </p>
              <p className="text-xs text-[#929EAD]">
                {settlementsError.message}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refetchSettlements()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Coba Lagi</span>
              </Button>
            </Card>
          ) : (settlements ?? []).length === 0 ? (
            <EmptyState
              icon={<HandCoins className="h-6 w-6" />}
              title="Belum ada riwayat settlement"
              description="Riwayat pelunasan sebagian maupun penuh akan muncul di sini setelah Anda mencatat transfer pembayaran."
            />
          ) : (
            <div data-testid="settlement-history-list" className="space-y-2.5">
              {(settlements ?? []).map((item) => {
                const senderName =
                  memberNameMap.get(item.from_user_id) ?? 'Pengirim';
                const receiverName =
                  memberNameMap.get(item.to_user_id) ?? 'Penerima';
                const creatorName =
                  memberNameMap.get(item.created_by) ?? 'Anggota';
                const reverserName = item.reversed_by
                  ? (memberNameMap.get(item.reversed_by) ?? 'Anggota')
                  : null;
                const isReversed = item.status === 'reversed';

                return (
                  <Card
                    key={item.id}
                    data-testid={`settlement-item-${item.id}`}
                    className={[
                      'p-4 space-y-3',
                      isReversed ? 'opacity-80 border-[#263241]' : '',
                    ].join(' ')}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#F3F6FA]">
                            {senderName}
                            {item.from_user_id === currentUserId
                              ? ' (Anda)'
                              : ''}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-[#929EAD]" />
                          <span className="text-sm font-semibold text-[#F3F6FA]">
                            {receiverName}
                            {item.to_user_id === currentUserId ? ' (Anda)' : ''}
                          </span>
                          <Badge variant={isReversed ? 'red' : 'green'}>
                            {isReversed ? 'Reversed' : 'Active'}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#929EAD]">
                          <span>{formatJakartaDateTime(item.settled_at)}</span>
                          <span>•</span>
                          <span>Dicatat oleh {creatorName}</span>
                          {item.note ? (
                            <>
                              <span>•</span>
                              <span className="text-[#F3F6FA]/90">
                                {item.note}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <p
                          data-testid={`settlement-amount-${item.id}`}
                          className={[
                            'text-base sm:text-lg font-semibold tabular-nums',
                            isReversed
                              ? 'text-[#929EAD] line-through'
                              : 'text-[#22C58B]',
                          ].join(' ')}
                        >
                          {formatIDR(item.amount)}
                        </p>

                        {!isReversed ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => handleOpenReversalModal(item)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Batalkan</span>
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {isReversed ? (
                      <div className="rounded-xl bg-[#111821] border border-[#F16B75]/25 px-3.5 py-2.5 text-xs text-[#929EAD] space-y-1">
                        <p>
                          Dibatalkan oleh{' '}
                          <span className="text-[#F3F6FA] font-medium">
                            {reverserName}
                          </span>
                          {item.reversed_at
                            ? ` pada ${formatJakartaDateTime(item.reversed_at)}`
                            : ''}
                        </p>
                        <p className="text-[#F3F6FA]/90">
                          Alasan: {item.reversal_reason}
                        </p>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Confirmation Modal for Create Settlement */}
      <Modal
        open={Boolean(confirmPayload)}
        onClose={handleCloseConfirmModal}
        title="Konfirmasi Pembayaran Settlement"
        description="Pastikan transfer pembayaran benar-benar telah terjadi sebelum menyimpan."
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={createMutation.isPending}
              onClick={handleCloseConfirmModal}
            >
              Batal
            </Button>
            <Button
              type="button"
              isLoading={createMutation.isPending}
              disabled={createMutation.isPending}
              onClick={() => void handleConfirmSettlement()}
            >
              {submitModalError ? 'Coba Lagi' : 'Konfirmasi & Simpan'}
            </Button>
          </>
        }
      >
        {confirmPayload ? (
          <div className="space-y-3 text-xs sm:text-sm">
            <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-[#929EAD]">Pengirim</span>
                <span className="font-medium text-[#F3F6FA]">
                  {memberNameMap.get(confirmPayload.from_user_id) ?? 'Pengirim'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#929EAD]">Penerima</span>
                <span className="font-medium text-[#F3F6FA]">
                  {memberNameMap.get(confirmPayload.to_user_id) ?? 'Penerima'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#929EAD]">Nominal</span>
                <span className="font-semibold text-[#22C58B] tabular-nums">
                  {formatIDR(confirmPayload.amount)}
                </span>
              </div>
              {confirmPayload.note ? (
                <div className="flex justify-between gap-2">
                  <span className="text-[#929EAD]">Catatan</span>
                  <span className="text-[#F3F6FA] text-right">
                    {confirmPayload.note}
                  </span>
                </div>
              ) : null}
            </div>

            {submitModalError ? (
              <div
                role="alert"
                className="rounded-xl bg-[#F16B75]/10 border border-[#F16B75]/30 p-3 text-xs text-[#F16B75]"
              >
                {submitModalError}
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Reversal Modal */}
      <Modal
        open={Boolean(reversalTarget)}
        onClose={handleCloseReversalModal}
        title="Batalkan Settlement (Reversal)"
        description="Settlement yang dibatalkan tetap disimpan dalam riwayat, tetapi efeknya pada Net Balance akan dicabut."
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={reverseMutation.isPending}
              onClick={handleCloseReversalModal}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={reverseMutation.isPending}
              disabled={
                reverseMutation.isPending || reversalReason.trim().length === 0
              }
              onClick={() => void handleConfirmReversal()}
            >
              Konfirmasi Reversal
            </Button>
          </>
        }
      >
        {reversalTarget ? (
          <div className="space-y-3">
            <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 text-xs space-y-1">
              <p className="text-[#929EAD]">
                {memberNameMap.get(reversalTarget.from_user_id) ?? 'Pengirim'} →{' '}
                {memberNameMap.get(reversalTarget.to_user_id) ?? 'Penerima'}
              </p>
              <p className="text-base font-semibold text-[#F3F6FA] tabular-nums">
                {formatIDR(reversalTarget.amount)}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reversal-reason"
                className="block text-xs font-medium text-[#929EAD]"
              >
                Alasan Pembatalan (Wajib)
              </label>
              <textarea
                id="reversal-reason"
                rows={3}
                maxLength={500}
                value={reversalReason}
                onChange={(e) => {
                  setReversalError(null);
                  setReversalReason(e.target.value);
                }}
                placeholder="Contoh: Salah nominal transfer atau duplikasi pencatatan"
                className="w-full rounded-xl bg-[#0B0F14] border border-[#263241] p-3 text-sm text-[#F3F6FA] placeholder:text-[#929EAD]/60 focus:outline-none focus:border-[#22C58B]"
              />
            </div>

            {reversalError ? (
              <div
                role="alert"
                className="rounded-xl bg-[#F16B75]/10 border border-[#F16B75]/30 p-3 text-xs text-[#F16B75]"
              >
                {reversalError}
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </AppShell>
  );
}
