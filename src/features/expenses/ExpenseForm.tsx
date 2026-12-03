import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { CategoryRow, SplitMode } from '@/types/database';
import type {
  ExpenseSharePayload,
  ExpenseWithDetails,
  WorkspaceContextData,
} from '@/types/domain';
import {
  formatIDR,
  formatIDRInputDigits,
  parseIDRInput,
} from '@/utils/currency';
import { getTodayJakartaDate } from '@/utils/date';
import { calculateExpenseShares } from '@/utils/split';
import { expenseFormSchema, type ExpenseFormValues } from './expenseSchema';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';

export interface SubmittedExpensePayload {
  title: string;
  total_amount: number;
  expense_date: string;
  category_id: string;
  paid_by_user_id: string;
  split_mode: SplitMode;
  note: string | null;
  shares: ExpenseSharePayload[] | null;
}

interface ExpenseFormProps {
  workspace: WorkspaceContextData;
  categories: CategoryRow[];
  initialExpense?: ExpenseWithDetails;
  activeSettlementCount: number;
  submitLabel: string;
  isSubmitting: boolean;
  serverError: string | null;
  onCancel: () => void;
  onSubmitPayload: (payload: SubmittedExpensePayload) => Promise<void>;
}

function toSafeNonNegativeBigInt(value: number | null): bigint | null {
  if (value === null || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return BigInt(value);
}

export function ExpenseForm({
  workspace,
  categories,
  initialExpense,
  activeSettlementCount,
  submitLabel,
  isSubmitting,
  serverError,
  onCancel,
  onSubmitPayload,
}: ExpenseFormProps) {
  const orderedMembers = workspace.members;
  const firstMember = orderedMembers[0];
  const secondMember = orderedMembers[1];

  const availableCategories = useMemo(() => {
    const active = categories.filter((cat) => cat.is_active);
    if (
      initialExpense?.category &&
      !initialExpense.category.is_active &&
      !active.some((c) => c.id === initialExpense.category?.id)
    ) {
      return [...active, initialExpense.category];
    }
    return active;
  }, [categories, initialExpense]);

  const initialFirstShare = initialExpense?.shares.find(
    (s) => s.user_id === firstMember?.user_id,
  )?.share_amount;
  const initialSecondShare = initialExpense?.shares.find(
    (s) => s.user_id === secondMember?.user_id,
  )?.share_amount;

  const [pendingPayload, setPendingPayload] =
    useState<SubmittedExpensePayload | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors },
  } = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseFormSchema),
    defaultValues: {
      title: initialExpense?.title ?? '',
      totalAmountInput: initialExpense
        ? formatIDRInputDigits(String(initialExpense.total_amount))
        : '',
      expense_date: initialExpense?.expense_date ?? getTodayJakartaDate(),
      category_id:
        initialExpense?.category_id ?? availableCategories[0]?.id ?? '',
      paid_by_user_id:
        initialExpense?.paid_by_user_id ??
        workspace.currentUserMember.user_id,
      split_mode: initialExpense?.split_mode ?? 'equal',
      shareFirstInput:
        initialFirstShare !== undefined
          ? formatIDRInputDigits(String(initialFirstShare))
          : '',
      shareSecondInput:
        initialSecondShare !== undefined
          ? formatIDRInputDigits(String(initialSecondShare))
          : '',
      note: initialExpense?.note ?? '',
    },
  });

  const watchedAmountInput = useWatch({ control, name: 'totalAmountInput' });
  const watchedPaidBy = useWatch({ control, name: 'paid_by_user_id' });
  const watchedSplitMode = useWatch({ control, name: 'split_mode' });
  const watchedShareFirst = useWatch({ control, name: 'shareFirstInput' });
  const watchedShareSecond = useWatch({ control, name: 'shareSecondInput' });

  const parsedTotal = parseIDRInput(watchedAmountInput ?? '');
  const parsedFirst = parseIDRInput(watchedShareFirst ?? '');
  const parsedSecond = parseIDRInput(watchedShareSecond ?? '');

  const equalPreview = useMemo(() => {
    if (!firstMember || !secondMember || !parsedTotal || parsedTotal <= 0) {
      return null;
    }
    return calculateExpenseShares(parsedTotal, 'equal', [
      firstMember.user_id,
      secondMember.user_id,
    ]);
  }, [firstMember, secondMember, parsedTotal]);

  const customDiff = useMemo(() => {
    const totalBigInt = toSafeNonNegativeBigInt(parsedTotal);
    if (totalBigInt === null) return null;
    const firstBigInt = toSafeNonNegativeBigInt(parsedFirst) ?? 0n;
    const secondBigInt = toSafeNonNegativeBigInt(parsedSecond) ?? 0n;
    return totalBigInt - (firstBigInt + secondBigInt);
  }, [parsedTotal, parsedFirst, parsedSecond]);

  const handleAmountChange = (
    field: 'totalAmountInput' | 'shareFirstInput' | 'shareSecondInput',
    raw: string,
  ) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    setValue(
      field,
      digitsOnly ? formatIDRInputDigits(digitsOnly) : '',
      { shouldValidate: true },
    );
  };

  const handleAutoFillSecondShare = () => {
    if (parsedTotal === null || parsedFirst === null) return;
    const remainder = Math.max(0, parsedTotal - parsedFirst);
    setValue(
      'shareSecondInput',
      formatIDRInputDigits(String(remainder)),
      { shouldValidate: true },
    );
  };

  const onFormValid = async (values: ExpenseFormValues) => {
    if (!firstMember || !secondMember) return;
    const totalAmount = parseIDRInput(values.totalAmountInput);
    if (totalAmount === null || totalAmount <= 0) return;

    const shares =
      values.split_mode === 'custom'
        ? calculateExpenseShares(
            totalAmount,
            'custom',
            [firstMember.user_id, secondMember.user_id],
            [
              parseIDRInput(values.shareFirstInput ?? '') ?? 0,
              parseIDRInput(values.shareSecondInput ?? '') ?? 0,
            ],
          )
        : null;

    const payload: SubmittedExpensePayload = {
      title: values.title.trim(),
      total_amount: totalAmount,
      expense_date: values.expense_date,
      category_id: values.category_id,
      paid_by_user_id: values.paid_by_user_id,
      split_mode: values.split_mode,
      note: values.note?.trim() ? values.note.trim() : null,
      shares,
    };

    if (initialExpense && activeSettlementCount > 0) {
      setPendingPayload(payload);
      return;
    }

    await onSubmitPayload(payload);
  };

  const handleConfirmEditWithSettlements = async () => {
    if (!pendingPayload) return;
    const payload = pendingPayload;
    setPendingPayload(null);
    await onSubmitPayload(payload);
  };

  if (!firstMember || !secondMember) {
    return (
      <Card className="p-6 text-sm text-[#F16B75]">
        Workspace membutuhkan tepat 2 anggota aktif sebelum mencatat
        pengeluaran.
      </Card>
    );
  }

  return (
    <>
      <Card className="p-5 sm:p-6">
        {initialExpense && activeSettlementCount > 0 && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-[#F4B860]/40 bg-[#F4B860]/10 p-3.5 text-xs text-[#F4B860]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Workspace ini memiliki {activeSettlementCount} settlement aktif.
              Mengubah nominal, pembayar, atau pembagian pengeluaran ini dapat
              mengubah jumlah atau arah saldo utang saat ini.
            </span>
          </div>
        )}

        {serverError && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-[#F16B75]/40 bg-[#F16B75]/10 p-3.5 text-xs text-[#F16B75]">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit(onFormValid)} className="space-y-5">
          <Input
            label="Deskripsi Pengeluaran"
            placeholder="Contoh: Makan malam berdua"
            error={errors.title?.message}
            {...register('title')}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="totalAmountInput"
                className="block text-xs font-medium text-[#929EAD]"
              >
                Nominal (IDR)
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm font-medium text-[#929EAD]">
                  Rp
                </span>
                <input
                  id="totalAmountInput"
                  inputMode="numeric"
                  placeholder="100.000"
                  className={[
                    'w-full h-11 rounded-xl bg-[#0B0F14] border pl-10 pr-3.5 text-sm text-[#F3F6FA] tabular-nums placeholder:text-[#929EAD]/60 focus:outline-none focus:ring-2 transition-colors',
                    errors.totalAmountInput
                      ? 'border-[#F16B75] focus:ring-[#F16B75]/30'
                      : 'border-[#263241] focus:border-[#22C58B] focus:ring-[#22C58B]/25',
                  ].join(' ')}
                  {...register('totalAmountInput', {
                    onChange: (e) =>
                      handleAmountChange('totalAmountInput', e.target.value),
                  })}
                />
              </div>
              {errors.totalAmountInput && (
                <p className="text-xs text-[#F16B75]">
                  {errors.totalAmountInput.message}
                </p>
              )}
            </div>

            <Input
              label="Tanggal Pengeluaran"
              type="date"
              error={errors.expense_date?.message}
              {...register('expense_date')}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="category_id"
              className="block text-xs font-medium text-[#929EAD]"
            >
              Kategori
            </label>
            <select
              id="category_id"
              className={[
                'w-full h-11 rounded-xl bg-[#0B0F14] border px-3.5 text-sm text-[#F3F6FA] focus:outline-none focus:ring-2 transition-colors',
                errors.category_id
                  ? 'border-[#F16B75] focus:ring-[#F16B75]/30'
                  : 'border-[#263241] focus:border-[#22C58B] focus:ring-[#22C58B]/25',
              ].join(' ')}
              {...register('category_id')}
            >
              {availableCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                  {!cat.is_active ? ' (Nonaktif)' : ''}
                </option>
              ))}
            </select>
            {errors.category_id && (
              <p className="text-xs text-[#F16B75]">
                {errors.category_id.message}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#929EAD]">
              Dibayar Oleh
            </span>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {orderedMembers.map((member) => {
                const selected = watchedPaidBy === member.user_id;
                const isSelf =
                  member.user_id === workspace.currentUserMember.user_id;
                return (
                  <button
                    key={member.user_id}
                    type="button"
                    onClick={() =>
                      setValue('paid_by_user_id', member.user_id, {
                        shouldValidate: true,
                      })
                    }
                    className={[
                      'flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer',
                      selected
                        ? 'border-[#22C58B] bg-[#22C58B]/10 text-[#F3F6FA]'
                        : 'border-[#263241] bg-[#0B0F14] text-[#929EAD] hover:text-[#F3F6FA]',
                    ].join(' ')}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {member.display_name}
                        {isSelf ? ' (Anda)' : ''}
                      </p>
                      <p className="text-[11px] capitalize text-[#929EAD]">
                        {member.role}
                      </p>
                    </div>
                    {selected && (
                      <CheckCircle2 className="h-4 w-4 text-[#22C58B] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
            {errors.paid_by_user_id && (
              <p className="text-xs text-[#F16B75]">
                {errors.paid_by_user_id.message}
              </p>
            )}
          </div>

          <div className="space-y-3">
            <span className="block text-xs font-medium text-[#929EAD]">
              Metode Pembagian (Split Method)
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setValue('split_mode', 'equal', { shouldValidate: true })
                }
                className={[
                  'rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer',
                  watchedSplitMode === 'equal'
                    ? 'border-[#22C58B] bg-[#22C58B]/10 text-[#F3F6FA]'
                    : 'border-[#263241] bg-[#0B0F14] text-[#929EAD] hover:text-[#F3F6FA]',
                ].join(' ')}
              >
                Equal Split (50:50)
              </button>
              <button
                type="button"
                onClick={() =>
                  setValue('split_mode', 'custom', { shouldValidate: true })
                }
                className={[
                  'rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-colors cursor-pointer',
                  watchedSplitMode === 'custom'
                    ? 'border-[#22C58B] bg-[#22C58B]/10 text-[#F3F6FA]'
                    : 'border-[#263241] bg-[#0B0F14] text-[#929EAD] hover:text-[#F3F6FA]',
                ].join(' ')}
              >
                Custom Split
              </button>
            </div>

            {watchedSplitMode === 'equal' ? (
              <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-[#929EAD]">
                  <span>Pratinjau Pembagian Equal</span>
                  {parsedTotal && parsedTotal % 2 !== 0 ? (
                    <span className="text-[#F4B860]">
                      Nominal ganjil (+Rp1 ke {secondMember.display_name})
                    </span>
                  ) : null}
                </div>
                {equalPreview ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] px-3 py-2 flex items-center justify-between text-xs">
                      <span className="text-[#929EAD] truncate">
                        {firstMember.display_name}
                      </span>
                      <span className="font-semibold text-[#F3F6FA] tabular-nums">
                        {formatIDR(equalPreview[0].share_amount)}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] px-3 py-2 flex items-center justify-between text-xs">
                      <span className="text-[#929EAD] truncate">
                        {secondMember.display_name}
                      </span>
                      <span className="font-semibold text-[#F3F6FA] tabular-nums">
                        {formatIDR(equalPreview[1].share_amount)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#929EAD]">
                    Masukkan nominal pengeluaran untuk melihat pembagian per
                    orang.
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#929EAD]">
                    Tentukan bagian masing-masing (IDR bulat)
                  </span>
                  {parsedTotal !== null && parsedFirst !== null && (
                    <button
                      type="button"
                      onClick={handleAutoFillSecondShare}
                      className="text-xs font-medium text-[#22C58B] hover:underline cursor-pointer"
                    >
                      Isi sisa ke {secondMember.display_name}
                    </button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="shareFirstInput"
                      className="block text-xs font-medium text-[#929EAD]"
                    >
                      Bagian {firstMember.display_name}
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-xs font-medium text-[#929EAD]">
                        Rp
                      </span>
                      <input
                        id="shareFirstInput"
                        inputMode="numeric"
                        placeholder="0"
                        className={[
                          'w-full h-10 rounded-xl bg-[#0B0F14] border pl-9 pr-3 text-sm text-[#F3F6FA] tabular-nums focus:outline-none focus:ring-2',
                          errors.shareFirstInput
                            ? 'border-[#F16B75] focus:ring-[#F16B75]/30'
                            : 'border-[#263241] focus:border-[#22C58B] focus:ring-[#22C58B]/25',
                        ].join(' ')}
                        {...register('shareFirstInput', {
                          onChange: (e) =>
                            handleAmountChange(
                              'shareFirstInput',
                              e.target.value,
                            ),
                        })}
                      />
                    </div>
                    {errors.shareFirstInput && (
                      <p className="text-xs text-[#F16B75]">
                        {errors.shareFirstInput.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="shareSecondInput"
                      className="block text-xs font-medium text-[#929EAD]"
                    >
                      Bagian {secondMember.display_name}
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-xs font-medium text-[#929EAD]">
                        Rp
                      </span>
                      <input
                        id="shareSecondInput"
                        inputMode="numeric"
                        placeholder="0"
                        className={[
                          'w-full h-10 rounded-xl bg-[#0B0F14] border pl-9 pr-3 text-sm text-[#F3F6FA] tabular-nums focus:outline-none focus:ring-2',
                          errors.shareSecondInput
                            ? 'border-[#F16B75] focus:ring-[#F16B75]/30'
                            : 'border-[#263241] focus:border-[#22C58B] focus:ring-[#22C58B]/25',
                        ].join(' ')}
                        {...register('shareSecondInput', {
                          onChange: (e) =>
                            handleAmountChange(
                              'shareSecondInput',
                              e.target.value,
                            ),
                        })}
                      />
                    </div>
                    {errors.shareSecondInput && (
                      <p className="text-xs text-[#F16B75]">
                        {errors.shareSecondInput.message}
                      </p>
                    )}
                  </div>
                </div>

                {parsedTotal !== null && customDiff !== null && (
                  <div className="flex items-center gap-2 text-xs pt-1">
                    <Info className="h-3.5 w-3.5 shrink-0 text-[#929EAD]" />
                    {customDiff === 0n ? (
                      <span className="text-[#22C58B] font-medium">
                        Total pembagian sesuai ({formatIDR(parsedTotal)}).
                      </span>
                    ) : (
                      <span className="text-[#F16B75] font-medium tabular-nums">
                        {customDiff > 0n
                          ? `Kurang ${formatIDR(customDiff)} dari total pengeluaran.`
                          : `Kelebihan ${formatIDR(-customDiff)} dari total pengeluaran.`}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="note"
              className="block text-xs font-medium text-[#929EAD]"
            >
              Catatan (Opsional)
            </label>
            <textarea
              id="note"
              rows={3}
              placeholder="Tambahkan detail tambahan bila perlu..."
              className="w-full rounded-xl bg-[#0B0F14] border border-[#263241] px-3.5 py-2.5 text-sm text-[#F3F6FA] placeholder:text-[#929EAD]/60 focus:outline-none focus:border-[#22C58B] focus:ring-2 focus:ring-[#22C58B]/25"
              {...register('note')}
            />
            {errors.note && (
              <p className="text-xs text-[#F16B75]">{errors.note.message}</p>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={onCancel}
              disabled={isSubmitting}
            >
              Batal
            </Button>
            <Button type="submit" isLoading={isSubmitting}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </Card>

      <Modal
        open={Boolean(pendingPayload)}
        onClose={() => setPendingPayload(null)}
        title="Konfirmasi Perubahan Pengeluaran"
        description="Workspace ini sudah memiliki catatan settlement aktif."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setPendingPayload(null)}
              disabled={isSubmitting}
            >
              Batal
            </Button>
            <Button
              onClick={handleConfirmEditWithSettlements}
              isLoading={isSubmitting}
            >
              Ya, Simpan Perubahan
            </Button>
          </>
        }
      >
        <p className="text-sm text-[#929EAD]">
          Menyimpan perubahan pada pengeluaran ini dapat mengubah nominal atau
          arah saldo bersih saat ini. Apakah Anda yakin ingin melanjutkan?
        </p>
      </Modal>
    </>
  );
}
