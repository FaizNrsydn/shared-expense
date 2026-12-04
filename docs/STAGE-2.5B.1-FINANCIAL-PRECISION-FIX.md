# FASE 6B — STAGE 2.5B.1: FINANCIAL PRECISION UI FIX

**Project:** Shared Expense (`D:\shared-expense`)  
**Branch / HEAD:** `main` @ `6082744` (`Stage 2.5B`)  
**Date:** 2026-12-03 (Asia/Jakarta)  
**Status:** `PASS` *(mocked unit & UI integration tests + full QC)* — **`WAITING FOR REVIEW`**

---

## 1. Executive Summary

Stage 2.5B.1 menutup residual risk pada live preview selisih Custom Split (`customDiff`) di `src/features/expenses/ExpenseForm.tsx` yang sebelumnya menggunakan penjumlahan JavaScript `Number` (`parsedTotal - ((parsedFirst ?? 0) + (parsedSecond ?? 0))`) serta `Math.abs(customDiff)` + `formatIDR(number)`.

Perhitungan `customDiff` kini menggunakan `BigInt` murni dengan helper defensif `toSafeNonNegativeBigInt`, dan `formatIDR` di `src/utils/currency.ts` kini menerima `number | bigint` agar selisih yang melebihi `Number.MAX_SAFE_INTEGER` (`9007199254740991`) tetap terformat akurat hingga satuan Rupiah tanpa overflow atau loss precision. Seluruh 146 tests (`17` files), `typecheck`, `lint`, `build`, dan `git diff --check` lulus dengan exit code `0`.

---

## 2. Audit Aritmetika di `ExpenseForm.tsx`

Pemeriksaan seluruh operasi aritmetika pada `src/features/expenses/ExpenseForm.tsx`:

1. **`customDiff` (baris 136–139 sebelum fix — RENTAN PRECISION LOSS):**
   - Sebelumnya: `parsedTotal - ((parsedFirst ?? 0) + (parsedSecond ?? 0))` memakai `Number`. Jika `parsedFirst = 9007199254740991` dan `parsedSecond = 2`, maka `9007199254740991 + 2` dalam IEEE-754 `Number` membulat menjadi `9007199254740992` (melenceng Rp1), sehingga selisih tampil `"Kelebihan Rp1"` alih-alih `"Kelebihan Rp2"`.
   - Selain itu, baris 542 memakai `formatIDR(Math.abs(customDiff))` berbasis `Number`, yang kembali kehilangan presisi saat selisih `> 9007199254740991` (misal `18014398509481981` membulat ke `18014398509481980`).
2. **`equalPreview` (baris 126–134):** Memanggil `calculateExpenseShares(parsedTotal, 'equal', ...)`. Karena `parsedTotal <= Number.MAX_SAFE_INTEGER`, `Math.floor(total / 2)` dan `total - firstShare` selalu berada dalam rentang safe integer tanpa kehilangan presisi.
3. **`handleAutoFillSecondShare` (baris 153–161):** `Math.max(0, parsedTotal - parsedFirst)`. Karena `parsedTotal` dan `parsedFirst` merupakan non-negative safe integer (`<= 9007199254740991`), selisihnya selalu berada di `[-MAX_SAFE_INTEGER, MAX_SAFE_INTEGER]` tanpa presisi hilang.
4. **Final Validation (`onFormValid` → `expenseSchema.ts` → `validateCustomShares`):** Sudah menggunakan `BigInt(shareFirst) + BigInt(shareSecond) !== BigInt(totalAmount)`.

---

## 3. Implementasi Perbaikan

1. **`src/features/expenses/ExpenseForm.tsx`:**
   - Menambahkan helper `toSafeNonNegativeBigInt(value: number | null): bigint | null` yang memvalidasi `value !== null && Number.isSafeInteger(value) && value >= 0` sebelum memanggil `BigInt(value)`, sehingga input kosong, tidak lengkap, atau melebihi batas tidak pernah melempar runtime exception (`SyntaxError`/`RangeError`).
   - Mengubah `customDiff` menjadi:
     ```ts
     const totalBigInt = toSafeNonNegativeBigInt(parsedTotal);
     if (totalBigInt === null) return null;
     const firstBigInt = toSafeNonNegativeBigInt(parsedFirst) ?? 0n;
     const secondBigInt = toSafeNonNegativeBigInt(parsedSecond) ?? 0n;
     return totalBigInt - (firstBigInt + secondBigInt);
     ```
   - Memperbarui render preview untuk membandingkan `customDiff === 0n` / `customDiff > 0n` dan memanggil `formatIDR(-customDiff)` secara langsung tanpa konversi `Number(...)` maupun `Math.abs(...)`.
2. **`src/utils/currency.ts`:**
   - Memperluas signature `formatIDR(amount: number | bigint): string` dengan cabang khusus `typeof amount === 'bigint'` yang memformat `-amount` (bila `< 0n`) langsung melalui `Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(abs)`.
   - Perilaku existing untuk `number`, kontrak validasi Custom Split, aturan `MAX_SAFE_INTEGER` (`9007199254740991`), dan format tampilan Rupiah tetap dipertahankan.

---

## 4. Regression Tests Baru

1. **`src/utils/__tests__/split.test.ts`:**
   - Memperluas test `formatIDR` untuk mencakup `bigint` bernilai `0n`, `18_014_398_509_481_981n` (`'Rp18.014.398.509.481.981'`), dan `-18_014_398_509_481_981n` (`'-Rp18.014.398.509.481.981'`).
2. **`src/features/expenses/__tests__/ExpenseManagement.test.tsx` (`10 → 11` tests):**
   - Menambahkan test end-to-end UI `ExpenseForm` untuk skenario:
     - **Input kosong / belum lengkap & bebas exception BigInt:** total kosong tidak merender banner diff; karakter non-numerik (`abc`) dan overflow (`9007199254740992`) disanitasi aman; share kosong dihitung sebagai `0n` saat total terisi.
     - **Nilai nominal normal:** kurang (`60.000 + 20.000` vs `100.000` → `Kurang Rp20.000...`), lebih (`60.000 + 50.000` → `Kelebihan Rp10.000...`), dan pas (`60.000 + 40.000` → `Total pembagian sesuai (Rp100.000).`).
     - **Share mendekati `MAX_SAFE_INTEGER`:** `9007199254740990 + 0` vs `9007199254740991` → `Kurang Rp1...`; `9007199254740990 + 1` → `Total pembagian sesuai (Rp9.007.199.254.740.991).`.
     - **Penjumlahan share melampaui `MAX_SAFE_INTEGER`:**
       - `9007199254740991 + 2` vs `9007199254740991` → tepat `Kelebihan Rp2 dari total pengeluaran.` (membuktikan bebas bug pembulatan `Number` `Rp1`).
       - `9007199254740991 + 9007199254740991` vs `1` → tepat `Kelebihan Rp18.014.398.509.481.981 dari total pengeluaran.`.

---

## 5. Files Changed

Hanya file yang sesuai scope Stage 2.5B.1:
- `M src/features/expenses/ExpenseForm.tsx`
- `M src/utils/currency.ts`
- `M src/features/expenses/__tests__/ExpenseManagement.test.tsx`
- `M src/utils/__tests__/split.test.ts`
- `?? STAGE-2.5B.1-FINANCIAL-PRECISION-FIX.md` *(laporan ini)*

*(Total diff tracked: `4 files changed, 132 insertions(+), 9 deletions(-)`)*

---

## 6. Full QC Results

Seluruh pemeriksaan dijalankan setelah seluruh perubahan selesai (`exit code 0`):

1. `npm.cmd run typecheck` (`tsc --noEmit`): **PASS**
2. `npm.cmd run lint` (`eslint .`): **PASS**
3. `npm.cmd test` (`vitest run`): **PASS** — **`17` test files**, **`146` tests passed**, `0` failed, `0` skipped (`ExpenseManagement.test.tsx`: `11/11` passed, `split.test.ts`: `7/7` passed)
4. `npm.cmd run build` (`tsc -b && vite build`): **PASS** — `3046` modules transformed, built in **`12.40s`**
5. `git diff --check`: **PASS**

---

## 7. Migration, Protected Files & Git Integrity

- **Migration `0001`–`0009`:** `0` perubahan; SHA-256 `supabase/migrations/0009_financial_precision_cap.sql` tetap `192A990AA1561CBEFE237C3382C994808D66F7DD173AF47391BED877BCA98D46`.
- **SQL Tests (`supabase/tests/*.sql`), `src/index.css`, dan hasil Stage 2.5A (`Auth*`, `WorkspaceRealtimeAndHooks`):** `0` perubahan (`git diff --name-only HEAD -- ...` kosong).
- **Database & Git Commit:** `0` SQL dieksekusi ke Supabase; `0` Git commit atau push dilakukan.

---

**STATUS: WAITING FOR REVIEW** *(Do not proceed to Stage 2.5C until approved).*
