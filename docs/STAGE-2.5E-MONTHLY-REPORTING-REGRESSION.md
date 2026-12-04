# FASE 6B — STAGE 2.5E: MONTHLY REPORTING REGRESSION TESTING

**Project:** Shared Expense (`D:\shared-expense`)  
**Branch / HEAD:** `main` @ `817f685` (`6B – 2.5C Split Bill & Balance`)  
**Audit Date:** 2026-12-04 (Asia/Jakarta)  
**Verdict:** **`PASS WITH CONDITIONS`** — **`GO`** untuk Stage 2.5F (menunggu persetujuan)

---

## 1. Executive Summary

Stage 2.5E mengaudit secara menyeluruh modul **Monthly Reporting** (`reportsService.ts`, `useMonthlyReports.ts`, `csvExport.ts`, `ReportsPage.tsx`, `DashboardPage.tsx`, `WorkspaceRealtimeProvider.tsx`, `src/utils/date.ts`, serta SQL RPC `public.get_monthly_report` pada `0008_monthly_report_rpc.sql` dan `0009_financial_precision_cap.sql`) mencakup agregasi bulanan, kategori, settlement/reversal lintas bulan, batas periode & zona waktu `Asia/Jakarta` (WIB), isolasi antar-workspace, presisi finansial `Number.MAX_SAFE_INTEGER`, error/loading handling, serta keamanan RPC.

- **Baseline Test (Monthly Reporting):** `2` files, **`13` passed, `0` failed, `0` skipped** (`reportsService.test.ts`: `7`, `ReportsPage.test.tsx`: `6`).
- **Audit Production Source:** **`0` bug production ditemukan**. Seluruh perhitungan SQL (`NUMERIC` intermediate → bounds check `±9007199254740991` → `::BIGINT`), invariant kategori/anggota, event-based settlement & cross-month reversal dengan batas `Asia/Jakarta`, serta validasi client (`parseSafeBigIntAmount`, `safeAdd`, `safeSubtract`, CSV formula neutralization, dan error sanitization) berfungsi sesuai spesifikasi. Tidak ada file production source yang diubah.
- **Perluasan Regression Tests (`+1` file baru, `+8` test cases):**
  - [reportsService.test.ts](file:///D:/shared-expense/src/features/reports/__tests__/reportsService.test.ts): `7 → 10` (`+3` tests).
  - [useMonthlyReports.test.tsx](file:///D:/shared-expense/src/features/reports/__tests__/useMonthlyReports.test.tsx): file baru (`+3` tests) menguji hook `useMonthlyReports` secara langsung.
  - [ReportsPage.test.tsx](file:///D:/shared-expense/src/features/reports/__tests__/ReportsPage.test.tsx): `6 → 8` (`+2` tests).
- **Full QC Pasca-Perluasan:** `typecheck`, `lint`, `vitest run` (**`18` files, `170` passed, `0` failed, `0` skipped**), `vite build` (`3046` modules, `12.12s`), dan `git diff --check` seluruhnya **PASS (`exit code 0`)**.

---

## 2. Git Baseline

Sebelum perubahan Stage 2.5E:
- **Branch:** `main`
- **HEAD:** `817f685` (`6B – 2.5C Split Bill & Balance`)
- **Perubahan Existing Stage 2.5D yang Dipertahankan Utuh (tanpa dimodifikasi):**
  - `M src/features/settlements/__tests__/SettlementsPage.test.tsx` (`+220`)
  - `M src/features/settlements/__tests__/settlementService.test.ts` (`+206`)
  - `M src/features/settlements/__tests__/useSettlements.test.tsx` (`+201`)
  - `?? STAGE-2.5D-SETTLEMENT-REGRESSION.md`
- **Protected Files (`supabase/migrations/`, `supabase/tests/`):** `0` perubahan terhadap `HEAD`.
- **SHA-256 `supabase/migrations/0009_financial_precision_cap.sql`:** `192A990AA1561CBEFE237C3382C994808D66F7DD173AF47391BED877BCA98D46`.

---

## 3. Daftar File yang Diaudit

- [reportsService.ts](file:///D:/shared-expense/src/features/reports/reportsService.ts) (`776` lines)
- [useMonthlyReports.ts](file:///D:/shared-expense/src/features/reports/useMonthlyReports.ts) (`64` lines)
- [csvExport.ts](file:///D:/shared-expense/src/features/reports/csvExport.ts) (`293` lines)
- [ReportsPage.tsx](file:///D:/shared-expense/src/features/reports/ReportsPage.tsx) (`1090` lines)
- [DashboardPage.tsx](file:///D:/shared-expense/src/features/split-bill/DashboardPage.tsx) (`Monthly Overview` & query wiring)
- [WorkspaceRealtimeProvider.tsx](file:///D:/shared-expense/src/features/split-bill/WorkspaceRealtimeProvider.tsx) (`['reports']` invalidation pada perubahan `expenses` & `settlements`)
- [date.ts](file:///D:/shared-expense/src/utils/date.ts) (`54` lines — `ASIA_JAKARTA_TZ`, `formatJakartaYearMonth`, `formatJakartaDateTime`, `getCurrentJakartaYearMonth`)
- [0008_monthly_report_rpc.sql](file:///D:/shared-expense/supabase/migrations/0008_monthly_report_rpc.sql) (`391` lines — definisi awal `public.get_monthly_report`)
- [0009_financial_precision_cap.sql](file:///D:/shared-expense/supabase/migrations/0009_financial_precision_cap.sql) (bagian `7`: lines `990–1382`, update `public.get_monthly_report` dengan batas aman `±9007199254740991`)
- [monthly_report_rpc.sql](file:///D:/shared-expense/supabase/tests/monthly_report_rpc.sql) (`466` lines — SQL test suite read-only)
- [reportsService.test.ts](file:///D:/shared-expense/src/features/reports/__tests__/reportsService.test.ts) (`791` lines sebelum perluasan)
- [ReportsPage.test.tsx](file:///D:/shared-expense/src/features/reports/__tests__/ReportsPage.test.tsx) (`979` lines sebelum perluasan)

---

## 4. Production Source Audit

### 4.1 Monthly Aggregation
- `public.get_monthly_report` (`0008` + `0009`) menghitung `v_curr_total_num`, `v_curr_count`, `v_prev_total_num`, dan `v_prev_count` dari `public.expenses` dengan filter `e.space_id = p_space_id AND e.deleted_at IS NULL AND e.expense_date >= start AND e.expense_date < end`.
- `DashboardPage.tsx` memfilter `expense.deleted_at === null` serta prefix `expense.expense_date.startsWith(currentYearMonth)` WIB dan menjumlahkan dengan `safeAdd`.
- Breakdown kategori (`categories`), spending per anggota (`members`), dan tren `6/12` bulan (`trend`) menjamin `SUM(categories) === overview.total_expense` dan `SUM(members.total_paid) === overview.total_expense`, baik di PostgreSQL maupun divalidasi ulang di `validateMonthlyReportResponse()` (`reportsService.ts`).

### 4.2 Settlement & Reversal
- Settlement tidak pernah masuk ke `total_expense`, `categories`, atau `members`.
- `get_monthly_report` menggunakan model berbasis event (`settled_at IN [v_settle_start_ts, v_settle_end_ts)` ATAU `status = 'reversed' AND reversed_at IN [v_settle_start_ts, v_settle_end_ts)`), serta mengevaluasi `effective_status` per akhir periode (`reversed_at < v_settle_end_ts`) sehingga pembatalan lintas bulan (mis. dibuat Januari, dibatalkan Februari) tetap menampilkan status `'active'` pada laporan Januari dan peristiwa `'reversed'` pada laporan Februari, lengkap dengan posisi kumulatif `period_end_active_total` / `period_end_active_count`.
- `validateMonthlyReportResponse()` mengaudit konsistensi `active_total`, `active_count`, `reversed_total`, `reversed_count`, wajibnya alasan pembatalan non-kosong pada item `reversed`, `fromUserId !== toUserId`, dan konsistensi `periodEndActiveTotal >= activeTotal` & `periodEndActiveCount >= activeCount`.

### 4.3 Period & Timezone
- Batas periode `expense_date` (`DATE`) di SQL dibentuk dengan `make_date(p_year, p_month, 1)` dan `(v_selected_start_date + interval '1 month')::DATE`, menangani pergantian tahun (`Desember → Januari`) maupun Februari kabisat (`28` vs `29` hari) tanpa pergeseran hari UTC.
- Batas `settlements.settled_at` / `reversed_at` (`TIMESTAMPTZ`) dihitung via `(v_selected_start_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta')` dan `(v_selected_end_date::TIMESTAMP AT TIME ZONE 'Asia/Jakarta')`.
- Frontend `src/utils/date.ts` menggunakan `date-fns-tz` (`formatInTimeZone(..., 'Asia/Jakarta', ...)` untuk `WIB`) dan `new Date(year, month - 1, 1)` lokal untuk `formatJakartaYearMonth`.

### 4.4 Workspace Isolation & Cache
- SQL RPC menyaring semua subquery (`expenses`, `categories` dengan `AND c.space_id = p_space_id`, `space_members`, `settlements`) menggunakan `p_space_id`.
- `useMonthlyReports` men-scope React Query key ke `['reports', normalizedSpaceId, year, month, trendMonths]`, menonaktifkan query saat `normalizedSpaceId` null (`enabled: Boolean(normalizedSpaceId)`), dan menerima invalidasi `['reports']` dari `useExpenses`, `useSettlements`, serta `WorkspaceRealtimeProvider` (yang mengabaikan payload event Realtime dengan `space_id` asing).

### 4.5 Financial Precision & Loading/Error Handling
- SQL `0009_financial_precision_cap.sql` menggunakan akumulator `::NUMERIC` dan menolak nilai di luar `[-9007199254740991, 9007199254740991]` sebelum cast `::BIGINT`.
- Frontend `reportsService.ts` dan `csvExport.ts` menggunakan `parseSafeBigIntAmount`, `safeAdd`, dan `safeSubtract`; nilai `> 9007199254740991` (mis. `'9007199254740992'`) langsung menghasilkan `ReportsServiceError(..., 'UNSAFE_AMOUNT')`.
- `ReportsPage.tsx` menampilkan `reports-loading` (skeleton) dan `reports-error` (tanpa pernah menampilkan `Rp0` palsu), menonaktifkan `Export CSV` selama `isLoading || Boolean(error) || !report`, dan menyediakan `refetch()` via tombol `Coba Lagi`.

### 4.6 Security
- `get_monthly_report` didefinisikan dengan `STABLE SECURITY DEFINER SET search_path = ''`, memeriksa `auth.uid() IS NOT NULL`, `public.is_space_member(p_space_id)`, jumlah anggota tepat 2, mencabut privilege `PUBLIC, anon` (`REVOKE ALL ... FROM PUBLIC, anon`), dan hanya mengizinkan `authenticated`.
- `mapRpcError()` pada `reportsService.ts` memetakan kode `401`/`PGRST301` → `UNAUTHORIZED`, `403`/`42501` → `FORBIDDEN`, `found 0` → `WORKSPACE_NOT_FOUND`, `22003` → `UNSAFE_AMOUNT`, dan membungkus error PostgreSQL lainnya ke pesan generik `RPC_ERROR` tanpa membocorkan nama tabel/kolom SQL.

---

## 5. Root Cause Analysis (Jika Ditemukan Bug)

- **Production Source Code:** **`0` bug ditemukan** (tidak ada perubahan production source).
- **Catatan Tipe Test Baru Selama Pengembangan Stage 2.5E:** Saat menambahkan file test baru `useMonthlyReports.test.tsx`, pemanggilan `tsc -b` (`npm.cmd run build`) menemukan `error TS2556` pada wrapper mock `supabase.channel` di `useMonthlyReports.test.tsx` (parameter spread vs zero-arg `vi.fn`) serta kebutuhan microtask/timer flush pada fake-timer polling test. Keduanya diselesaikan di `useMonthlyReports.test.tsx` sebelum verifikasi final.

---

## 6. Regression Test Expansion

Celah coverage yang ditutup pada Stage 2.5E:
1. [reportsService.test.ts](file:///D:/shared-expense/src/features/reports/__tests__/reportsService.test.ts) (`+3` test cases):
   - **Empty workspace & CSV zero-state:** Verifikasi `percentageChange === null` (`N/A` di CSV), `categories: []`, `contributionPercentage: [0, 0]`, marker `'Tidak ada pengeluaran'` & `'Tidak ada aktivitas settlement pada bulan ini'`.
   - **Februari kabisat, MoM negatif, tren 12 bulan, & batas WIB:** Verifikasi `2024-02`, `amount_change: -150_000` (`-75%`), panjang tren `12`, serta konversi `'2024-02-29T16:30:00Z'` menjadi `'29 Feb 2024, 23:30 WIB'` di CSV.
   - **Parameter bounds, RPC auth/permission/overflow & structural tampering:** Verifikasi batas tahun `1999`/`2101`, `trendMonths: 3`, mapping RPC `UNAUTHORIZED`, `FORBIDDEN`, `WORKSPACE_NOT_FOUND`, `UNSAFE_AMOUNT` (`22003`), mismatch sum kategori, overflow sum dua kategori melebihi `MAX_SAFE_INTEGER`, mismatch `settlement_summary`, dan item `reversed` tanpa `reversal_reason`.
2. [useMonthlyReports.test.tsx](file:///D:/shared-expense/src/features/reports/__tests__/useMonthlyReports.test.tsx) (file baru, `+3` test cases):
   - Query key scoping per `(spaceId, year, month, trendMonths)`, status `idle` ketika `spaceId` null/kosong, serta clean state tanpa data stale saat berpindah `SPACE_A → SPACE_B` dan bulan.
   - Aktivasi fallback polling `15_000` ms ketika `WorkspaceRealtimeProvider` terkelola namun belum `SUBSCRIBED`, dan penghentian polling setelah status `SUBSCRIBED`.
   - Pencegahan race condition overwrite saat perpindahan bulan konkuren (`Jan` lambat disalip `Feb` cepat) dan pembaruan cache via `invalidateQueries({ queryKey: ['reports'] })`.
3. [ReportsPage.test.tsx](file:///D:/shared-expense/src/features/reports/__tests__/ReportsPage.test.tsx) (`+2` test cases):
   - Menonaktifkan tombol `Export CSV` saat `isLoading` dan state error, menampilkan `EmptyState` & badge `N/A` saat workspace kosong, serta format perubahan MoM negatif (`-Rp60.000`, `-60%`) tanpa tanda `+` setelah retry.
   - Akurasi tampilan nominal `Number.MAX_SAFE_INTEGER` (`Rp9.007.199.254.740.991`) serta isolasi laporan penuh saat berpindah dari `SPACE_A` ke `SPACE_B`.

---

## 7. Hasil Baseline vs Final Test

- **Monthly Reporting Suites:**
  - Baseline: `2` files, **`13`** passed, `0` failed, `0` skipped.
  - Final Stage 2.5E: `3` files, **`21`** passed, `0` failed, `0` skipped (`+1` file, `+8` test cases).
- **Full Repository Suite:**
  - Sebelum Stage 2.5E (pasca Stage 2.5D): `17` files, `162` passed.
  - Sesudah Stage 2.5E: `18` files, **`170`** passed, `0` failed, `0` skipped (`+1` file, `+8` test cases).

---

## 8. Targeted Test Results

Perintah: `npm.cmd test -- src/features/reports/__tests__/reportsService.test.ts src/features/reports/__tests__/useMonthlyReports.test.tsx src/features/reports/__tests__/ReportsPage.test.tsx`

- **Exit Code:** `0`
- **Test Files:** `3 passed (3)`
- **Total Tests:** `21 passed (21)`, `0` failed, `0` skipped (`Duration 14.98s`)
  - `reportsService.test.ts`: `10` passed
  - `useMonthlyReports.test.tsx`: `3` passed
  - `ReportsPage.test.tsx`: `8` passed

---

## 9. Full QC Results

Seluruh perintah dijalankan setelah edit final dan selesai dengan **exit code `0`**:

1. `npm.cmd run typecheck` (`tsc --noEmit`): **PASS** (`exit 0`)
2. `npm.cmd run lint` (`eslint .`): **PASS** (`exit 0`)
3. `npm.cmd test` (`vitest run`): **PASS** (`exit 0`) — **`18` test files**, **`170` tests passed**, `0` failed, `0` skipped (`Duration 24.80s`)
4. `npm.cmd run build` (`tsc -b && vite build`): **PASS** (`exit 0`) — **`3046` modules transformed**, built in **`12.12s`** (`dist/index.html` `0.83 kB`, `dist/assets/index-qv-TB03p.css` `31.19 kB`, `dist/assets/index-Dwb9hnU7.js` `1,310.19 kB`)
5. `git diff --check`: **PASS** (`exit 0`)

---

## 10. Financial Precision Verification

- Batas aman `Number.MAX_SAFE_INTEGER` (`9007199254740991`) dan penolakan `9007199254740992` (`UNSAFE_AMOUNT`) terverifikasi di `reportsService.ts` (`validateMonthlyReportResponse` + `mapRpcError`), `csvExport.ts` (`9007199254740991` utuh tanpa pembulatan float), dan `ReportsPage.tsx` (`Rp9.007.199.254.740.991`).
- Penjumlahan antar-kategori diuji mendeteksi overflow (`5_000_000_000_000_000 + 5_000_000_000_000_000` → `UNSAFE_AMOUNT`), dan SQL `0009_financial_precision_cap.sql` menegakkan batas `±9007199254740991` menggunakan `NUMERIC` sebelum `::BIGINT`.

---

## 11. Timezone & Settlement Verification

- Audit `0008` / `0009` + [monthly_report_rpc.sql](file:///D:/shared-expense/supabase/tests/monthly_report_rpc.sql) mengonfirmasi batas WIB `Asia/Jakarta` untuk settlement dan pemisahan laporan Januari vs Februari pada reversal lintas bulan.
- Test frontend memverifikasi rendering UI & ekspor CSV untuk skenario Januari aktif / Februari carryover + reversal, konversi `'2024-02-29T16:30:00Z' → '29 Feb 2024, 23:30 WIB'`, tahun kabisat `2024-02`, serta peralihan Desember → Januari.

---

## 12. Workspace Isolation Verification

- Query key `['reports', spaceId, year, month, trendMonths]` mengisolasi cache per workspace & periode; test hook dan UI memastikan perpindahan `SPACE_A → SPACE_B` tidak membocorkan nominal lama, `WorkspaceRealtimeProvider` mengabaikan event Realtime dari `space_id` asing, dan SQL `0009` memfilter `expenses`, `categories`, `space_members`, serta `settlements` secara ketat menurut `p_space_id` dan `public.is_space_member(p_space_id)`.

---

## 13. Protected Files Integrity

- **Branch & HEAD:** `main` @ `817f685` (`0` commit, `0` push, `0` perintah destruktif).
- **Perubahan Stage 2.5D:** Tetap utuh di working tree (`3` file test settlements + `STAGE-2.5D-SETTLEMENT-REGRESSION.md`).
- **Perubahan Stage 2.5E:** Hanya penambahan test & laporan:
  - `M src/features/reports/__tests__/reportsService.test.ts`
  - `M src/features/reports/__tests__/ReportsPage.test.tsx`
  - `?? src/features/reports/__tests__/useMonthlyReports.test.tsx`
  - `?? STAGE-2.5E-MONTHLY-REPORTING-REGRESSION.md`
- **Migration `0001–0009` & `supabase/tests/`:** `0` perubahan (`git diff --name-only HEAD -- supabase/migrations/ supabase/tests/` kosong).
- **SHA-256 `0009_financial_precision_cap.sql`:** `192A990AA1561CBEFE237C3382C994808D66F7DD173AF47391BED877BCA98D46` (identik).
- **Secrets, Docker, Deployment & DB Execution:** Tidak membaca/mengubah `.env*`, tidak menjalankan Docker, tidak melakukan deployment, dan tidak mengeksekusi SQL ke Supabase.

---

## 14. Residual Risks

1. **Mocked Client/Service vs Live Supabase Execution:** Seluruh `21` test vitest pada modul Monthly Reporting menggunakan mock `supabase.rpc` / `fetchMonthlyReport` di `jsdom`; eksekusi live RPC `public.get_monthly_report` terhadap data dinamis lintas bulan + Realtime WebSocket pada Supabase Staging dan browser nyata belum dijalankan ulang pada stage ini (**NOT VERIFIED** di Stage 2.5E; suite SQL `monthly_report_rpc.sql` dilaporkan telah lulus pada Stage 2.4E sebelumnya).

---

## 15. Final GO / NO-GO Recommendation

- **Final Verdict Stage 2.5E:** **`PASS WITH CONDITIONS`** *(21/21 Monthly Reporting tests, 170/170 full repository tests, `tsc --noEmit`, `eslint .`, `vite build`, dan protected files integrity lulus dengan exit code `0`; kondisi: verifikasi live browser/Supabase multi-akun pada environment Staging tetap menjadi bagian verifikasi E2E terpisah).*
- **Rekomendasi untuk Stage 2.5F:** **`GO`** — Modul Monthly Reporting terverifikasi akurat, konsisten, presisi tinggi, dan siap dilanjutkan setelah review dan persetujuan pengguna.

**STATUS: STAGE 2.5E SELESAI — MENUNGGU REVIEW SEBELUM STAGE 2.5F.**
