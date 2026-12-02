import { z } from 'zod';
import { parseIDRInput } from '@/utils/currency';
import { validateCustomShares } from '@/utils/split';

export const expenseFormSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Deskripsi pengeluaran wajib diisi')
      .max(150, 'Deskripsi maksimal 150 karakter'),
    totalAmountInput: z.string().trim().min(1, 'Nominal wajib diisi'),
    expense_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal pengeluaran tidak valid'),
    category_id: z.string().uuid('Pilih kategori pengeluaran'),
    paid_by_user_id: z.string().uuid('Pilih anggota yang membayar'),
    split_mode: z.enum(['equal', 'custom']),
    shareFirstInput: z.string().optional(),
    shareSecondInput: z.string().optional(),
    note: z.string().max(1000, 'Catatan maksimal 1000 karakter').optional(),
  })
  .superRefine((data, ctx) => {
    const totalAmount = parseIDRInput(data.totalAmountInput);
    if (totalAmount === null || totalAmount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalAmountInput'],
        message: 'Nominal harus berupa bilangan bulat lebih dari Rp0',
      });
      return;
    }

    if (data.split_mode === 'custom') {
      const firstShare = parseIDRInput(data.shareFirstInput ?? '');
      const secondShare = parseIDRInput(data.shareSecondInput ?? '');

      if (firstShare === null || firstShare < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shareFirstInput'],
          message: 'Nominal bagian harus bilangan bulat >= 0',
        });
      }
      if (secondShare === null || secondShare < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shareSecondInput'],
          message: 'Nominal bagian harus bilangan bulat >= 0',
        });
      }

      if (firstShare !== null && secondShare !== null) {
        const validationMessage = validateCustomShares(
          totalAmount,
          firstShare,
          secondShare,
        );
        if (validationMessage) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['shareSecondInput'],
            message: validationMessage,
          });
        }
      }
    }
  });

export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;
