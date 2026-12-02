# Phase 3 Implementation Plan — Net Balance Calculation Engine, Dashboard & Split Bill Overview (Final v1.3)

**Status Dokumen:** Final v1.3 — Menunggu Persetujuan Implementasi  
**Acuan Utama:** [PRD-Shared-Expense.md](file:///D:/shared-expense/docs/PRD-Shared-Expense.md) dan Implementation Plan v1.3  
**Cakupan:** Fase 3 saja (Net Balance Engine, Dashboard, Split Bill Overview). Tidak mencakup Settlement Management UI/RPC (Fase 4) maupun Monthly Reporting (Fase 5).

---

## Ringkasan Revisi v1.3

1. **Realtime Fallback State (`isRealtimeManaged`)**:
   - *Perubahan*: Menambahkan flag `isRealtimeManaged: boolean` pada `WorkspaceRealtimeProvider` (`true` saat Provider aktif pada workspace, `false` pada fallback context ketika Provider tidak tersedia seperti pada unit test terisolasi).
   - *Alasan Teknis*: Membedakan secara tegas kondisi "Provider tidak tersedia" dari kondisi "Provider aktif tetapi koneksi Realtime belum `SUBSCRIBED`". Polling 15 detik (`refetchInterval: 15_000`) **hanya** aktif apabila `isRealtimeManaged && !isRealtimeConnected`, dan berhenti saat `isRealtimeConnected === true` maupun saat Provider tidak ada.
2. **SQL `NUMERIC` Intermediate Calculation Sebelum Cast `BIGINT`**:
   - *Perubahan*: Seluruh CTE agregasi (`SUM(...)`) dan perhitungan akhir `net_balance` (`total_paid_num - total_shares_num + settlements_sent_num - settlements_received_num`) serta pemeriksaan invarian `SUM(net_balance_num) = 0` di `public.get_workspace_balance` dijalankan dalam tipe **`NUMERIC`** terlebih dahulu, lalu setiap angka divalidasi berada dalam batas `[-9223372036854775808, 9223372036854775807]` **sebelum** dikonversi ke `::BIGINT`.
   - *Alasan Teknis*: Mencegah PostgreSQL melempar error `bigint out of range` yang tidak terkontrol di tengah operasi aritmetika `BIGINT` sebelum validasi batas dijalankan.
3. **Database Overflow Test (`supabase/tests/net_balance_rpc.sql`)**:
   - *Perubahan*: Menambahkan skenario uji ke-10 pada `supabase/tests/net_balance_rpc.sql` untuk membuktikan `get_workspace_balance` menolak agregasi yang melebihi batas `BIGINT` (menggunakan `BEGIN; ... ROLLBACK;` tanpa menyisakan data test).

---

## Ringkasan Revisi v1.2 (Dipertahankan)

1. **Shared Realtime Status via `WorkspaceRealtimeProvider` (React Context)**: Satu subscription dibuat pada level workspace aktif (`WorkspaceReadyRoute`), dibagikan melalui `useWorkspaceRealtimeStatus()` kepada `useNetBalance` dan `useExpenses`.
2. **Safe Integer Accumulation (`safeAdd` / `safeSubtract`) & Batas `BIGINT` SQL**: Pemeriksaan `Number.isSafeInteger` pada **setiap** tahap akumulasi (`totalPaid`, `totalShares`, `settlementsSent`, `settlementsReceived`, `netBalance`, `runningExpenseBalance`, dan penjumlahan kedua share).
3. **Deterministic Owner/Member Ordering & Pemetaan Berbasis `user_id`/`role`**: `ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC, m.joined_at ASC, m.user_id ASC` di SQL dan pemetaan berbasis `user_id`/`role` di frontend (`TEST 12`).

---

## 1. Analisis Kondisi Aktual Proyek

Berdasarkan inspeksi langsung terhadap seluruh source code dan file migration di `D:\shared-expense`:

1. **Struktur Proyek Aktual**:
   - `src/features/auth/` — AuthProvider, Login, Register, Forgot/Reset Password, RouteGuards (`PublicOnlyRoute`, `AuthRoute`, `OnboardingRoute`, `InvitePartnerRoute`, `WorkspaceReadyRoute`).
   - `src/features/workspace/` — `workspaceService.ts`, `useWorkspace.ts`, `WorkspaceOnboardingPage.tsx`, `InvitationPendingPage.tsx`, `AcceptInvitePage.tsx`, `Phase1DashboardPlaceholder.tsx`.
   - `src/features/expenses/` — `expenseService.ts`, `useExpenses.ts`, `expenseSchema.ts`, `ExpenseForm.tsx`, `ExpensesPage.tsx`, `NewExpensePage.tsx`, `ExpenseDetailPage.tsx`, `EditExpensePage.tsx`.
   - `src/features/settings/` — `categoryService.ts`, `useCategories.ts`, `SettingsPage.tsx`.
   - `src/features/split-bill/` — **Belum ada** (akan dibuat pada Fase 3).
   - `src/utils/` — `currency.ts`, `date.ts`, `navigation.ts`, `split.ts`. (`finance.ts` **belum ada**).

2. **`src/App.tsx` dan Routing**:
   - Di dalam `<WorkspaceReadyRoute />`, rute `/dashboard` dan `/split-bill` saat ini memetakan ke `<Phase1DashboardPlaceholder />`.
   - [Sidebar.tsx](file:///D:/shared-expense/src/components/layout/Sidebar.tsx) dan [MobileNav.tsx](file:///D:/shared-expense/src/components/layout/MobileNav.tsx) sudah menautkan `/dashboard` dan `/split-bill`.

3. **`src/types/database.ts` dan `src/types/domain.ts`**:
   - `database.ts` sudah memuat `ProfileRow`, `SharedSpaceRow`, `SpaceMemberRow`, `CategoryRow`, `ExpenseRow`, `ExpenseShareRow`, dan `SettlementRow`.
   - `domain.ts` sudah memuat `WorkspaceMember`, `WorkspaceContextData`, dan `ExpenseWithDetails`; akan ditambah tipe Fase 3 (`WorkspaceMemberBalance`, `BalanceSummary`, `ExpenseContributionItem`, `RealtimeConnectionStatus`).

4. **Migration `0001`–`0005` & Penomoran Baru**:
   - `0001`–`0005` sudah diterapkan di Supabase Cloud dan **tidak diubah**.
   - `public.space_members` berisi anggota aktif MVP (`id, space_id, user_id, role ('owner'|'member'), joined_at`).
   - Migration baru Fase 3 menggunakan nomor **`0006_net_balance_rpc.sql`** (Fase 4: `0007_settlement_rpcs.sql`, Fase 5: `0008_monthly_report_rpc.sql`).

5. **Pola Desain UI & Konfigurasi Test**:
   - Dark minimalist fintech theme (`#0B0F14`–`#929EAD`), `Inter`, `tabular-nums`, `formatIDR` (`Rp100.000` tanpa desimal).
   - Vitest 3.x + React Testing Library + `jsdom` (`npm.cmd test`), `typecheck`, `lint`, `build`.

---

## 2. Arsitektur Net Balance Engine

- **Single Cumulative Net Balance Model**: PostgreSQL RPC `get_workspace_balance` adalah *source of truth*; tidak ada kolom saldo manual yang disimpan pada `shared_spaces` atau `space_members`.
- Pembayaran bergantian antar anggota memperbarui `TotalPaid` & `TotalShares` dan otomatis mengompensasikan atau membalik arah utang (*balance reversal*) tanpa pernah dicatat sebagai settlement.
- Hanya `expenses` dengan `deleted_at IS NULL` dan `settlements` dengan `status = 'active'` yang dihitung.

---

## 3. Formula SQL & TypeScript

### 3.1 Rumus Matematis Inti
Untuk setiap anggota $U \in \{A, B\}$ dalam workspace:

$$\text{NetBalance}(U) = \text{TotalPaid}(U) - \text{TotalShares}(U) + \text{SettlementsSent}(U) - \text{SettlementsReceived}(U)$$

Invarian wajib:

$$\text{NetBalance}(A) + \text{NetBalance}(B) = 0$$

### 3.2 Implementasi SQL (`NUMERIC` Intermediate), Batas `BIGINT` & Ordering (`0006_net_balance_rpc.sql`)
- **4 CTE Teragregasi Terpisah dalam `NUMERIC`** (`paid_agg`, `share_agg`, `sent_agg`, `recv_agg`): memakai `COALESCE(SUM(...), 0)::NUMERIC` tanpa cast `::BIGINT` prematur di CTE, lalu di-`LEFT JOIN` ke 2 anggota `public.space_members` untuk mencegah penggandaan JOIN dan tetap mengembalikan `0` bagi anggota yang belum bertransaksi.
- **Perhitungan & Validasi Batas `BIGINT` dalam `NUMERIC` Sebelum Casting**:
  - Menghitung `net_balance_num := total_paid_num - total_shares_num + settlements_sent_num - settlements_received_num` seluruhnya dalam tipe **`NUMERIC`**.
  - Memvalidasi setiap nilai intermediate (`total_paid_num`, `total_shares_num`, `settlements_sent_num`, `settlements_received_num`) **dan** hasil akhir `net_balance_num` berada dalam rentang `[-9223372036854775808::NUMERIC, 9223372036854775807::NUMERIC]` sebelum melakukan cast `::BIGINT` (jika melampaui batas, melempar `RAISE EXCEPTION 'Workspace balance calculation exceeds BIGINT bounds'`).
  - Memvalidasi `COUNT(*) = 2` dan `SUM(net_balance_num) = 0` dalam `NUMERIC`.
- **Deterministic Ordering**:
  ```sql
  ORDER BY
    CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC,
    m.joined_at ASC,
    m.user_id ASC
  ```
  Menjamin `owner` selalu menempati urutan pertama dan `member` urutan kedua.
- **Publikasi Realtime**: Blok `DO $$` idempoten memastikan `public.expenses` terdaftar pada publikasi `supabase_realtime` (tanpa mendaftarkan `public.settlements`).

### 3.3 Implementasi Pure TypeScript (`src/utils/finance.ts`)
1. **`parseSafeBigIntAmount(value: unknown, fieldName: string): number`**:
   - Menerima `number` atau `string` integer; menolak `null`/`undefined`/desimal/`NaN`/`Infinity`.
   - Memeriksa rentang `[BigInt(Number.MIN_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER)]` sebelum konversi ke `Number`.
2. **`safeAdd(a: number, b: number, context?: string): number` & `safeSubtract(a: number, b: number, context?: string): number`**:
   - Memvalidasi kedua operand dengan `Number.isSafeInteger`, melakukan operasi via `BigInt` (`BigInt(a) + BigInt(b)` / `BigInt(a) - BigInt(b)`), lalu memvalidasi hasil akhir masih di dalam `[Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]` sebelum mengembalikan `number`.
   - Dipakai pada **seluruh** akumulasi: `totalPaid`, `totalShares`, `settlementsSent`, `settlementsReceived`, `netBalance`, `runningExpenseBalance`, dan penjumlahan kedua `share_amount`.
3. **`calculateNetBalance(orderedMembers, expenses, settlements)`**:
   - Memvalidasi tepat 2 anggota workspace unik (`user_id` berbeda, mendukung pemetaan eksplisit berdasarkan `user_id` & `role`, mengurutkan hasil deterministik: `owner` terlebih dahulu lalu `joined_at ASC, user_id ASC`).
   - Memfilter hanya `expenses` dengan `deleted_at === null` dan `settlements` dengan `status === 'active'`.
   - Memvalidasi setiap expense aktif: `total_amount > 0` (safe int), `paid_by_user_id` milik salah satu anggota, tepat 2 `expense_shares`, tanpa `user_id` duplikat, kedua `user_id` milik anggota workspace, tiap `share_amount >= 0` (safe int), dan `safeAdd(share0, share1) === total_amount`.
   - Memvalidasi setiap settlement aktif: `amount > 0` (safe int), `from_user_id !== to_user_id`, keduanya anggota workspace.
   - Menggunakan `safeAdd`/`safeSubtract` untuk setiap penjumlahan akumulasi dan memverifikasi `safeAdd(balanceA, balanceB) === 0`.
4. **`calculateRemainingDebt(netBalance: number): number`**:
   - Memvalidasi `Number.isSafeInteger(netBalance)` (termasuk batas `Number.MIN_SAFE_INTEGER`) dan mengembalikan `Math.abs(netBalance)`.
5. **`getBalanceSummary(currentUserId, partnerName, balances)`**:
   - Mencari `currentUser` dan `partner` berdasarkan **`user_id`**, bukan indeks array.
   - Mengembalikan `{ status: 'YOU_OWE' | 'YOU_ARE_OWED' | 'ALL_SET', amount, currentUserBalance, partnerBalance, headline, description }`.
6. **`validateSettlement(amount, fromUserId, toUserId, balances)`**:
   - Validasi murni (tanpa UI/RPC settlement): memvalidasi `Number.isSafeInteger(amount) && amount > 0`, `fromUserId !== toUserId`, `fromUser` adalah debtor (`netBalance < 0`), `toUser` adalah creditor (`netBalance > 0`), dan `amount <= Math.abs(fromBalance)`.
7. **`calculateExpenseContributions(members, currentUserId, expenses)`**:
   - Mengidentifikasi Owner vs Member berdasarkan `role` (`'owner'` vs `'member'`, fallback `joined_at ASC, user_id ASC`) dan current user berdasarkan `user_id`.
   - Mengurutkan expense aktif secara deterministik: **`expense_date ASC, created_at ASC, id ASC`**.
   - Menghitung per transaksi: `totalAmount`, `paidByUserId`, `paidByName`, `shareOwner`, `shareMember`, `effectOnCurrentUser` (via `safeSubtract`), dan `runningExpenseBalance` (via `safeAdd`).
   - Menghasilkan juga `totalExpenseNetForCurrentUser` (total efek dari pengeluaran saja), yang dibedakan secara eksplisit dari **Net Balance Akhir** bila ada settlement aktif.

---

## 4. Struktur Output RPC `public.get_workspace_balance(p_space_id UUID)`

```sql
RETURNS TABLE (
  user_id UUID,
  display_name VARCHAR(100),
  role VARCHAR(16),
  total_paid BIGINT,
  total_shares BIGINT,
  settlements_sent BIGINT,
  settlements_received BIGINT,
  net_balance BIGINT,
  balance_status TEXT
)
```

- Diurutkan: `ORDER BY CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC, m.joined_at ASC, m.user_id ASC`.
- Bersifat read-only (`STABLE`).

---

## 5. Daftar File yang Akan Dibuat dan Diubah

### File Baru
1. `supabase/migrations/0006_net_balance_rpc.sql` — RPC `public.get_workspace_balance(p_space_id UUID)` + batas `BIGINT` + order `role` prioritas + publikasi `supabase_realtime` untuk `public.expenses`.
2. `supabase/tests/net_balance_rpc.sql` — Pengujian non-destruktif SQL (`BEGIN; ... ROLLBACK;`) mencakup 10 skenario keamanan, agregasi, dan overflow `BIGINT`.
3. `src/utils/finance.ts` — Pure TypeScript engine (`parseSafeBigIntAmount`, `safeAdd`, `safeSubtract`, `calculateNetBalance`, `calculateRemainingDebt`, `getBalanceSummary`, `validateSettlement`, `calculateExpenseContributions`).
4. `src/utils/__tests__/finance.test.ts` — Unit test wajib `TEST 1`–`TEST 12`.
5. `src/features/split-bill/WorkspaceRealtimeProvider.tsx` — React Context & hook `useWorkspaceRealtimeStatus()` (`{ status, isRealtimeConnected, isRealtimeManaged }`) yang mengelola **satu** subscription Supabase Realtime untuk `public.expenses` per workspace aktif.
6. `src/features/split-bill/balanceService.ts` — Memanggil `get_workspace_balance`, memvalidasi via `parseSafeBigIntAmount`, dan memetakan baris berdasarkan `user_id`/`role`.
7. `src/features/split-bill/useNetBalance.ts` — Hook TanStack Query (`['net-balance', spaceId]`) yang mengaktifkan polling fallback `15_000 ms` hanya saat `isRealtimeManaged && !isRealtimeConnected`.
8. `src/features/split-bill/BalanceHeroCard.tsx` — Komponen ringkasan saldo (`YOU OWE` / `YOU ARE OWED` / `ALL SET`).
9. `src/features/split-bill/DashboardPage.tsx` — Halaman Dashboard lengkap.
10. `src/features/split-bill/SplitBillPage.tsx` — Halaman Split Bill Overview & timeline kontribusi transaksi.
11. `src/features/split-bill/__tests__/DashboardAndSplitBill.test.tsx` — Integration test `DashboardPage`, `SplitBillPage`, dan `WorkspaceRealtimeProvider` (satu channel, cleanup, dan transisi polling fallback).

### File yang Diubah
1. `src/types/domain.ts` — Menambahkan tipe Fase 3 (`WorkspaceMemberBalance`, `BalanceDirectionStatus`, `BalanceSummaryStatus`, `BalanceSummary`, `ExpenseContributionItem`, `RealtimeConnectionStatus`).
2. `src/utils/date.ts` — Menambahkan `getCurrentJakartaYearMonth()`.
3. `src/features/expenses/expenseService.ts` — Memakai `parseSafeBigIntAmount` saat menormalisasi `total_amount` dan `share_amount`.
4. `src/features/expenses/useExpenses.ts` — Membaca `isRealtimeManaged` & `isRealtimeConnected` dari `useWorkspaceRealtimeStatus()` untuk mengaktifkan `refetchInterval: 15_000` hanya ketika `isRealtimeManaged && !isRealtimeConnected`.
5. `src/features/auth/RouteGuards.tsx` — Membungkus `<Outlet context={workspace} />` di `WorkspaceReadyRoute` dengan `<WorkspaceRealtimeProvider spaceId={workspace.space.id}>` sehingga hanya ada 1 subscription pada level workspace aktif untuk seluruh halaman.
6. `src/App.tsx` — Menghubungkan `/dashboard` dan `/split-bill` ke `<DashboardPage />` dan `<SplitBillPage />`.

---

## 6. Rancangan Sinkronisasi Realtime, Dashboard & Split Bill

### 6.1 Shared Realtime Context (`WorkspaceRealtimeProvider`) + Polling Fallback
- **Single Subscription Scope**: `WorkspaceReadyRoute` merender `<WorkspaceRealtimeProvider spaceId={workspace.space.id}>`. Seluruh route di dalamnya (`/dashboard`, `/expenses`, `/split-bill`, `/settings`) berbagi satu channel `workspace-expenses-${spaceId}`.
- **Event Handler**: Mendengarkan `postgres_changes` (`event: '*'`, `schema: 'public'`, `table: 'expenses'`, `filter: space_id=eq.${spaceId}`) untuk `INSERT`, `UPDATE`, dan perubahan `deleted_at`. Setiap event menginvalidasi `['expenses', spaceId]`, `['expense']`, dan `['net-balance', spaceId]`.
- **Lifecycle & Cleanup**: `useEffect` selalu memanggil `supabase.removeChannel(channel)` saat `spaceId` berubah atau user logout (`WorkspaceReadyRoute` unmount).
- **Status Sharing & Fallback Polling (`isRealtimeManaged`)**:
  - Ketika `WorkspaceRealtimeProvider` terpasang pada workspace aktif, context menyediakan `{ status, isRealtimeConnected: status === 'SUBSCRIBED', isRealtimeManaged: true }`.
  - Ketika `WorkspaceRealtimeProvider` **tidak** terpasang (misalnya pada unit test komponen terisolasi tanpa `WorkspaceReadyRoute`), fallback context menyediakan `{ status: 'IDLE', isRealtimeConnected: false, isRealtimeManaged: false }` tanpa membuat subscription.
  - `useNetBalance` dan `useExpenses` menghitung `shouldPoll = isRealtimeManaged && !isRealtimeConnected`:
    - `isRealtimeManaged === false`: polling **mati** (`refetchInterval = false`).
    - `isRealtimeManaged === true && isRealtimeConnected === false` (mis. `CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`, atau sedang menyambung): polling `15_000 ms` **aktif** secara sinkron di seluruh halaman aktif.
    - `isRealtimeManaged === true && isRealtimeConnected === true` (`SUBSCRIBED`): polling otomatis **berhenti** (`refetchInterval = false`).

### 6.2 `DashboardPage.tsx` & `BalanceHeroCard.tsx`
- Menampilkan status `YOU OWE` / `YOU ARE OWED` / `ALL SET` dengan nama partner (dipetakan via `user_id`), nominal Rupiah `tabular-nums`, indikator status sinkronisasi ringan, total pengeluaran bulan berjalan WIB, ringkasan `Total Dibayar` & `Total Tanggungan` User A & User B (dipetakan via `role`/`user_id`), 5 transaksi terbaru, shortcut menuju `/expenses/new` dan `/split-bill`, serta loading/empty/error states.

### 6.3 `SplitBillPage.tsx`
- Menampilkan `BalanceHeroCard`, 2 kartu perbandingan anggota (Owner & Member berdasarkan `role`), penjelasan rumus Net Balance & kompensasi pembayaran bergantian, serta timeline kontribusi transaksi dari `calculateExpenseContributions` (`expense_date ASC, created_at ASC, id ASC`).
- **Pemisahan Jelas Expense Running Balance vs Final Net Balance**:
  - Setiap baris timeline menampilkan Total Pengeluaran, Pembayar, Share Owner, Share Member, Efek Transaksi, dan **Running Balance Pengeluaran**.
  - Apabila terdapat settlement aktif (`settlementsSent > 0` atau `settlementsReceived > 0`), ditampilkan panel rekonsiliasi terpisah: *Saldo Kumulatif Pengeluaran* + *Penyesuaian Settlement Aktif* = *Net Balance Akhir Saat Ini* (dari `get_workspace_balance`), sehingga tidak pernah disamakan atau membingungkan.

---

## 7. Matriks Skenario Pengujian

### 7.1 Unit Tests TypeScript (`src/utils/__tests__/finance.test.ts`)
| ID | Skenario | Cakupan & Ekspektasi |
|---|---|---|
| **TEST 1** | Equal Split | A bayar Rp100.000 (50:50) → A `+Rp50.000`, B `-Rp50.000` |
| **TEST 2** | Odd Amount | A bayar Rp100.001 (equal) → Owner `Rp50.000`, Member `Rp50.001`, total `Rp100.001`; A `+Rp50.001`, B `-Rp50.001` |
| **TEST 3** | Custom Split | A bayar Rp100.000 (A `70k`, B `30k`) → A `+Rp30.000`, B `-Rp30.000` |
| **TEST 4** | Alternating Payments | Senin A Rp100k; Selasa B Rp40k → B berutang Rp30.000 kepada A |
| **TEST 5** | Balance Reversal | A Rp100k, lalu B Rp120k → A berutang Rp10.000 kepada B |
| **TEST 6** | Expense Edit | Edit nominal/pembayar/share → saldo sesuai state terbaru |
| **TEST 7** | Soft Delete | Expense `deleted_at !== null` → dikecualikan sepenuhnya |
| **TEST 8** | Settlement Calculation | Utang B Rp100k → settle Rp30k → sisa Rp70k → settle Rp70k → Rp0; settlement `reversed` kembali ke saldo; `validateSettlement` menolak overpay & non-debtor |
| **TEST 9** | Balance Invariant | Kombinasi multi-expense & settlement → `Balance A + Balance B = 0` |
| **TEST 10** | Strict Validation & Safe Accumulation | Tolak anggota != 2, shares != 2, `user_id` duplikat, `user_id` non-member, sum shares != total, non-integer/negatif, `parseSafeBigIntAmount > MAX_SAFE_INTEGER`, serta **overflow akumulasi** di `safeAdd`/`safeSubtract` pada `totalPaid`, `totalShares`, `settlementsSent`, `settlementsReceived`, `netBalance`, `runningExpenseBalance`, dan penjumlahan shares |
| **TEST 11** | Contribution Timeline Order | Urutan deterministik `expense_date ASC, created_at ASC, id ASC`, efek transaksi, dan `runningExpenseBalance` |
| **TEST 12** | Deterministic Owner/Member Mapping | Meskipun urutan input array anggota dibalik (`member` dulu lalu `owner`), hasil `calculateNetBalance` dan `getBalanceSummary` tetap menempatkan `owner` di urutan pertama dan memetakan saldo berdasarkan `user_id`/`role` secara akurat |

### 7.2 Database RPC Tests (`supabase/tests/net_balance_rpc.sql`)
Non-destruktif (`BEGIN; ... ROLLBACK;`):
1. Member A mengakses workspace sendiri → berhasil, urutan baris `owner` lalu `member`.
2. Member B mengakses workspace sama → hasil identik.
3. Non-member (`authenticated`) → ditolak (`Access denied`).
4. `anon` → ditolak (`permission denied`).
5. Workspace kosong → 2 baris dengan seluruh nominal `0` dan status `'settled'`.
6. Expense soft-deleted (`deleted_at IS NOT NULL`) → dikecualikan.
7. Settlement `'reversed'` → dikecualikan.
8. Campuran active expenses + active settlements → agregasi `total_paid`, `total_shares`, `settlements_sent`, `settlements_received` akurat tanpa duplikasi JOIN.
9. `SUM(net_balance) = 0`.
10. **Overflow `BIGINT` Aggregation**: Menyisipkan dua expense aktif bernilai `5_000_000_000_000_000_000` (`5e18`) beserta masing-masing 2 `expense_shares` yang sah (total `10e18` > batas `BIGINT` `9.22e18`) di dalam subtransaksi, memanggil `get_workspace_balance`, dan memastikan RPC melempar exception overflow yang jelas lalu di-rollback bersih tanpa menyisakan data pengujian.

---

## 8. Strategi Keamanan, RLS & Konsistensi Menyeluruh
- `0006_net_balance_rpc.sql`: `SECURITY DEFINER`, `SET search_path = ''`, *schema-qualified names*, cek `auth.uid() IS NOT NULL`, `p_space_id IS NOT NULL`, `public.is_space_member(p_space_id)`, `REVOKE PUBLIC/anon`, `GRANT EXECUTE TO authenticated`, `STABLE` (read-only).
- Supabase Realtime `public.expenses` terisolasi oleh policy `SELECT` RLS `is_space_member(space_id)`.
- Konsistensi tipe: PostgreSQL `BIGINT` (divalidasi dari `NUMERIC` `SUM(...)` sebelum cast) ↔ TypeScript `safe integer` (divalidasi via `parseSafeBigIntAmount` + `safeAdd`/`safeSubtract`).

---

## 9. Risiko Implementasi & Mitigasi

| Risiko | Mitigasi |
|---|---|
| **Subscription berulang antar halaman** | Satu subscription di `WorkspaceRealtimeProvider` pada `WorkspaceReadyRoute`; status dibagikan via Context. |
| **Overflow akumulasi integer JS / SQL** | `safeAdd`/`safeSubtract` (`BigInt` + `isSafeInteger` check) di TS; seluruh agregasi & perhitungan `net_balance` di SQL memakai `NUMERIC` lalu divalidasi terhadap batas `BIGINT` sebelum cast. |
| **Asumsi indeks array `[0]`/`[1]`** | `ORDER BY` memprioritaskan `role = 'owner'` di SQL, dan frontend memetakan berdasarkan `user_id` & `role`. |
| **Penggandaan JOIN SQL** | 4 CTE teragregasi terpisah dalam `NUMERIC` + `LEFT JOIN`. |
| **Realtime terputus vs Provider tidak ada** | Flag `isRealtimeManaged` pada `WorkspaceRealtimeProvider` memastikan polling fallback `15_000 ms` hanya aktif bila `isRealtimeManaged && !isRealtimeConnected`, dan berhenti saat `SUBSCRIBED`. |
| **Kebingungan Running Balance vs Final Net Balance** | Pemisahan eksplisit dan blok rekonsiliasi settlement pada `SplitBillPage`. |

---

## 10. Tahapan Implementasi & Acceptance Criteria Fase 3

**Tahapan**: (1) `0006_net_balance_rpc.sql` & `supabase/tests/net_balance_rpc.sql` → (2) `domain.ts`, `date.ts`, `finance.ts`, `expenseService.ts` & `finance.test.ts` (`TEST 1`–`12`) → (3) `WorkspaceRealtimeProvider.tsx`, `balanceService.ts`, `useNetBalance.ts`, `useExpenses.ts`, `RouteGuards.tsx` → (4) `BalanceHeroCard.tsx`, `DashboardPage.tsx`, `SplitBillPage.tsx`, `App.tsx` → (5) `DashboardAndSplitBill.test.tsx` + QC (`typecheck`, `lint`, `test`, `build`).

**Acceptance Criteria**:
1. `0006_net_balance_rpc.sql` aman, read-only, mengurutkan `owner` lalu `member`, menghitung dalam `NUMERIC` sebelum cast & menjaga batas `BIGINT` serta `Balance(A) + Balance(B) = 0`, mendaftarkan `public.expenses` ke `supabase_realtime`, dan seluruh 10 skenario `supabase/tests/net_balance_rpc.sql` (termasuk uji overflow `BIGINT`) valid.
2. `TEST 1`–`12` di `finance.test.ts` lulus 100%, termasuk validasi akumulasi `safeAdd`/`safeSubtract` dan pemetaan `user_id`/`role`.
3. `WorkspaceRealtimeProvider` membuat tepat 1 subscription per workspace aktif, membersihkannya saat unmount/ganti space, menyediakan `isRealtimeManaged`, dan memastikan polling fallback `15_000 ms` hanya aktif saat `isRealtimeManaged && !isRealtimeConnected`.
4. `DashboardPage` dan `SplitBillPage` menampilkan saldo dan kontribusi riil tanpa dummy data serta membedakan *Running Balance Pengeluaran* dari *Net Balance Akhir*.
5. `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test`, dan `npm.cmd run build` lulus bersih; tidak ada fitur Fase 4/5 maupun perubahan pada `0001`–`0005`.
