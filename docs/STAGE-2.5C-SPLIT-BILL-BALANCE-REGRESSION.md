# FASE 6B — STAGE 2.5C: SPLIT BILL & BALANCE REGRESSION TESTING

**Project:** Shared Expense (`D:\shared-expense`)  
**Branch / HEAD:** `main` @ `6082744` (`Stage 2.5B`)  
**Audit Date:** 2026-12-03 (Asia/Jakarta)  
**Status:** **`PASS WITH CONDITIONS`** — **`GO`** untuk Stage 2.5D (menunggu persetujuan)

---

## 1. Executive Summary

Stage 2.5C mengaudit seluruh modul **Split Bill**, **Net Balance**, **Settlement Interaction**, **Workspace Isolation**, dan **Realtime/Cache Sync** dengan tetap menjaga utuh perubahan **Stage 2.5B.1** yang belum di-commit.

- **Baseline Test (8 suite terkait):** `99 passed, 0 failed, 0 skipped` (dari `146` total tests di seluruh repository).
- **Audit Production Source (A–E):** Seluruh perhitungan saldo (`balanceService.ts`, `finance.ts`), pembagian split (`split.ts`), validasi settlement (`settlementService.ts`, `useSettlements.ts`, `SettlementsPage.tsx`), tampilan UI (`DashboardPage.tsx`, `SplitBillPage.tsx`, `BalanceHeroCard.tsx`), dan sinkronisasi (`WorkspaceRealtimeProvider.tsx`) terverifikasi menggunakan arithmetic `BigInt` / `safeAdd` / `safeSubtract` dan invariant zero-sum.
- **Temuan Bug Production Nyata:** Teridentifikasi **1 bug timer leak pada `src/components/ui/Toast.tsx`** (`window.setTimeout(..., 4500)` tanpa `clearTimeout` pada `dismissToast` maupun cleanup `useEffect` saat `ToastProvider` unmount) yang memicu unhandled `ReferenceError: window is not defined` pasca-teardown pada test run penuh. Bug telah diperbaiki langsung pada `Toast.tsx`.
- **Celah Coverage Ditutup (`+3` test cases baru):** `balanceService.test.ts` (`19 → 20`) dan `DashboardAndSplitBill.test.tsx` (`8 → 10`).
- **Full QC Pasca-Perbaikan:** `typecheck`, `lint`, `vitest run` (**`17` files, `149` passed, `0` errors**), `vite build` (`3046` modules, `15.15s`), dan `git diff --check` lulus dengan **exit code `0`**.

---

## 2. Git Baseline

Sebelum perubahan Stage 2.5C:
- **Branch:** `main`
- **HEAD:** `6082744` (`Stage 2.5B`)
- **Perubahan Stage 2.5B.1 (dipertahankan penuh tanpa modifikasi):**
  - `M src/features/expenses/ExpenseForm.tsx` (`+20/-5`)
  - `M src/utils/currency.ts` (`+11/-4`)
  - `M src/features/expenses/__tests__/ExpenseManagement.test.tsx` (`+101`)
  - `M src/utils/__tests__/split.test.ts` (`+9/-1`)
  - `?? STAGE-2.5B.1-FINANCIAL-PRECISION-FIX.md`
- **Protected Files (`supabase/migrations/`, `supabase/tests/`):** `0` perubahan terhadap `HEAD`.

---

## 3. Source Code Audit

Verifikasi struktur aktual repository (tanpa asumsi nama path):

- **Split Bill & Balance (`src/features/split-bill/`):**
  - `balanceService.ts`: Memvalidasi 2 anggota unik, invariant `net_balance_1 + net_balance_2 === 0` (`safeAdd`), verifikasi silang rumus `BigInt(totalPaid) - BigInt(totalShares) + BigInt(settlementsSent) - BigInt(settlementsReceived) === BigInt(netBalance)`, status konsisten (`creditor`/`debtor`/`settled`), batas `±9007199254740991`, serta pemetaan error RPC (`UNAUTHORIZED`, `FORBIDDEN`, `WORKSPACE_NOT_FOUND`, `UNSAFE_AMOUNT`, `INVARIANT_VIOLATION`, `NETWORK_ERROR`, `RPC_ERROR`) tanpa membocorkan skema internal.
  - `useNetBalance.ts`: Isolasi query key `['net-balance', normalizedSpaceId]` dan fallback polling 15 detik hanya saat managed & tidak `SUBSCRIBED`.
  - `SplitBillPage.tsx`, `DashboardPage.tsx`, `BalanceHeroCard.tsx`: Memakai `getBalanceSummary`, `calculateExpenseContributions` (`safeAdd`/`safeSubtract` berbasis `BigInt`), pengecualian `deleted_at !== null`, catatan rekonsiliasi settlement aktif, serta loading/error state tanpa pernah menampilkan `Rp0` palsu.
- **Settlement Management (`src/features/settlements/`):**
  - `settlementService.ts`, `useSettlements.ts`, `pendingSettlementStorage.ts`, `SettlementsPage.tsx`: Memanggil `create_settlement` & `reverse_settlement` atomik, mengecek batas utang berjalan, arah pembayar (`debtor → creditor`), self-settlement, reason non-whitespace, double reversal, retensi `client_request_id` scoped `(userId, spaceId)`, rekonsiliasi server, serta blokir replay transaksi reversed (`REPLAYED_REVERSED_SETTLEMENT`).
- **Workspace & Utilities (`src/features/workspace/workspaceService.ts`, `src/utils/finance.ts`, `src/utils/split.ts`):**
  - `workspaceService.ts` *(path aktual di `src/features/workspace/`, bukan `src/services/`)* men-scope lookup ke `.eq('user_id', userId.trim())`; `finance.ts` memakai akumulator `BigInt` (`0n`) dan `parseSafeBigIntAmount` untuk semua metrik dan timeline.
- **UI Toast Provider (`src/components/ui/Toast.tsx`):** Ditemukan timer leak (`setTimeout` tidak dibersihkan saat dismiss/unmount).

---

## 4. Root Cause Jika Ditemukan Bug

- **File Bermasalah:** `src/components/ui/Toast.tsx` (baris 28–41 sebelum fix).
- **Akar Masalah:** `showToast()` memanggil `window.setTimeout(() => { dismissToast(id); }, 4500)` tanpa menyimpan ID timer maupun membersihkannya di `dismissToast()` atau `useEffect` cleanup saat `ToastProvider` unmount.
- **Dampak:** Di runtime browser, timer terus berjalan setelah komponen unmount atau notifikasi ditutup manual; pada Vitest run penuh (`17` files), timer `4500ms` dari `ExpenseManagement.test.tsx` menembak setelah `jsdom` teardown dan menghasilkan unhandled `ReferenceError: window is not defined` di `dispatchSetState` (`exit code 1`).
- **Perbaikan:** Menyimpan timer di `timersRef` (`Map<string, ReturnType<typeof setTimeout>>`), membersihkan timer di `dismissToast(id)` bila masih aktif, dan membersihkan seluruh timer tersisa di `useEffect` unmount cleanup.
- **Bug Perhitungan Saldo / Split / Workspace / Settlement:** `0` ditemukan.

---

## 5. Regression Tests Sebelum dan Sesudah

- **Targeted 8 Suite (Split Bill, Balance, Settlements, Utils):**
  - Sebelum Stage 2.5C: `8` files, **`99`** tests passed.
  - Sesudah Stage 2.5C: `8` files, **`102`** tests passed (`+3` test cases baru).
- **Seluruh Repository Suite:**
  - Sebelum Stage 2.5C (setelah Stage 2.5B.1): `17` files, **`146`** tests passed.
  - Sesudah Stage 2.5C: `17` files, **`149`** tests passed (`+3` test cases baru, `0` failed, `0` skipped, `0` unhandled errors).

**Celah Coverage yang Ditambahkan:**
1. `balanceService.test.ts` (`19 → 20` tests):
   - Pemetaan error server `exceeds BIGINT bounds` → `UNSAFE_AMOUNT` dan `invariant violated` → `INVARIANT_VIOLATION` dari `get_workspace_balance` RPC.
   - Validasi komponen settlement aktif (`settlements_sent` & `settlements_received`) dalam invariant `net_balance` serta penolakan `settlements_sent < 0`.
2. `DashboardAndSplitBill.test.tsx` (`8 → 10` tests):
   - `SplitBillPage`: Equal Split ganjil (`Rp99.999` → `49.999 / 50.000`), Custom Split dengan share `0` (`0 / 50.000`), tampilnya `Catatan Rekonsiliasi Settlement Aktif`, dan update live menjadi `ALL SETTLED` melalui Realtime event `settlements` `INSERT`.
   - `SplitBillPage`: Loading/error recovery dengan retry tanpa menampilkan `Rp0` palsu, empty state, dan isolasi cache antarworkspace (`Space A` tidak bocor ke `Space B` pada `SplitBillPage`).

---

## 6. Daftar Perubahan

**Ditambahkan/Diubah pada Stage 2.5C:**
- `M src/components/ui/Toast.tsx` *(perbaikan production bug cleanup timer unmount/dismiss)*
- `M src/features/split-bill/__tests__/balanceService.test.ts` (`+1` test case)
- `M src/features/split-bill/__tests__/DashboardAndSplitBill.test.tsx` (`+2` test cases)
- `STAGE-2.5C-SPLIT-BILL-BALANCE-REGRESSION.md` *(laporan ini)*

**Perubahan Stage 2.5B.1 (dipertahankan penuh & tidak diubah):**
- `M src/features/expenses/ExpenseForm.tsx`
- `M src/utils/currency.ts`
- `M src/features/expenses/__tests__/ExpenseManagement.test.tsx`
- `M src/utils/__tests__/split.test.ts`
- `STAGE-2.5B.1-FINANCIAL-PRECISION-FIX.md`

---

## 7. Hasil Targeted Tests

Perintah: `npm.cmd test -- src/features/split-bill/__tests__/balanceService.test.ts src/features/split-bill/__tests__/DashboardAndSplitBill.test.tsx src/features/split-bill/__tests__/WorkspaceRealtimeAndHooks.test.tsx src/features/settlements/__tests__/settlementService.test.ts src/features/settlements/__tests__/useSettlements.test.tsx src/features/settlements/__tests__/SettlementsPage.test.tsx src/utils/__tests__/finance.test.ts src/utils/__tests__/split.test.ts`

- **Exit Code:** `0`
- **Test Files:** `8 passed (8)`
- **Total Tests:** `102 passed (102)`, `0 failed`, `0 skipped`
  - `balanceService.test.ts`: `20` passed
  - `DashboardAndSplitBill.test.tsx`: `10` passed
  - `WorkspaceRealtimeAndHooks.test.tsx`: `16` passed
  - `settlementService.test.ts`: `10` passed
  - `useSettlements.test.tsx`: `12` passed
  - `SettlementsPage.test.tsx`: `8` passed
  - `finance.test.ts`: `19` passed
  - `split.test.ts`: `7` passed

---

## 8. Hasil Full QC

Seluruh perintah dijalankan setelah edit final dan selesai dengan **exit code `0`**:

1. `npm.cmd run typecheck` (`tsc --noEmit`): **PASS**
2. `npm.cmd run lint` (`eslint .`): **PASS**
3. `npm.cmd test` (`vitest run`): **PASS** — **`17` test files**, **`149` tests passed**, `0` failed, `0` skipped, **`0` unhandled errors**
4. `npm.cmd run build` (`tsc -b && vite build`): **PASS** — `3046` modules transformed, built in **`15.15s`**
5. `git diff --check`: **PASS**

---

## 9. Protected Files Integrity

- **Branch & HEAD:** `main` @ `6082744` (`0` commit, `0` push, `0` reset/checkout).
- **Stage 2.5B.1 Changes:** Tetap utuh di working tree.
- **Migration `0001`–`0009`:** `0` perubahan; SHA-256 `0009_financial_precision_cap.sql` tetap `192A990AA1561CBEFE237C3382C994808D66F7DD173AF47391BED877BCA98D46`.
- **SQL Tests (`supabase/tests/`):** `0` perubahan.
- **Operasi Database & Secrets:** `0` SQL dieksekusi ke Supabase; `.env*` tidak dibaca/diubah.

---

## 10. Residual Risks

1. **Mocked Client vs Live Two-Account E2E:** Seluruh 149 test Vitest mem-mock `@/lib/supabase` dan layer service; eksekusi browser E2E live dua akun riil terhadap Supabase Staging (termasuk WebSocket Realtime Postgres Changes lintas tab/perangkat) belum dijalankan pada stage ini.

---

## 11. Rekomendasi GO / NO-GO untuk Stage 2.5D

- **Verdict Stage 2.5C:** **`PASS WITH CONDITIONS`** *(149/149 mocked unit/integration tests, Toast timer leak fix, typecheck, lint, build, dan Git integrity seluruhnya PASS; kondisi: live E2E multi-akun di browser belum dijalankan).*
- **Rekomendasi untuk Stage 2.5D (Settlement):** **`GO`** — Seluruh fondasi Net Balance, Split Bill, validasi `BigInt`, proteksi idempotency/reversal, dan sinkronisasi cache sudah teruji bersih tanpa regresi.

**STATUS: WAITING FOR STAGE 2.5C REVIEW.**
