# FASE 6B — STAGE 2.5A: AUTHENTICATION & WORKSPACE REGRESSION TESTING

**Project:** Shared Expense (`D:\shared-expense`)  
**Branch / HEAD:** `main` @ `380b2a9`  
**Audit Date:** 2026-12-03 (Asia/Jakarta)  
**Workflow:** `PLAN → BASELINE TEST → REVIEW → IMPLEMENT TEST FIX → QC`

---

## 1. Executive Summary

Stage 2.5A melakukan regression audit dan pengujian menyeluruh pada modul **Authentication**, **Workspace Routing & Access Control**, serta **Realtime Lifecycle** tanpa menyentuh database Supabase, migration `0001`–`0009`, `src/index.css`, maupun production source code.

- **Baseline Test (Tahap 4):** `3` file test (`AuthSessionIsolation.test.tsx`, `AuthRouting.test.tsx`, `WorkspaceRealtimeAndHooks.test.tsx`) berjalan sebelum perubahan apa pun dengan hasil **`19 passed, 0 failed, 0 skipped`**.
- **Audit Production Source:** Tidak ditemukan bug pada `AuthProvider.tsx`, `RouteGuards.tsx`, `pendingSettlementStorage.ts`, `useSettlements.ts`, `workspaceService.ts`, `useWorkspace.ts`, maupun `WorkspaceRealtimeProvider.tsx` — seluruh mekanisme isolasi akun, pembersihan cache, retensi `hadUncertainFailure: true`, guard generasi subscription, serta reconnect/polling fallback sudah berjalan sesuai spesifikasi.
- **Perbaikan Cakupan Test (Tahap 5):** Ditemukan 7 celah cakupan pengujian regresi dan seluruhnya ditutup melalui penambahan assertion/test case pada `AuthSessionIsolation.test.tsx` (`+1` test, total `3`), `AuthRouting.test.tsx` (`+1` test, total `5`), dan `WorkspaceRealtimeAndHooks.test.tsx` (`+3` test, total `16`).
- **Final QC (Tahap 6):** `typecheck`, `lint`, `vitest run` (**`17` test files, `139` tests passed**), `vite build` (`3046` modules), dan `git diff --check` seluruhnya selesai dengan **exit code `0`**.
- **Final Verdict:** **`PASS WITH CONDITIONS`** *(seluruh unit/integration regression test dengan mocked Supabase client lulus 100% (`24/24` pada 3 suite target, `139/139` total), dengan catatan bahwa skenario 2 akun riil terhadap live Supabase Auth & Realtime belum dieksekusi pada tahap ini).*

---

## 2. Git Baseline

Pemeriksaan sebelum modifikasi Stage 2.5A (`git branch --show-current`, `git rev-parse --short HEAD`, `git status --short`, `git diff --stat`, `git diff --check`):

- **Branch:** `main`
- **HEAD:** `380b2a9` (`FASE 6B Stage 2.3 - SQL Test Compatibility Fix`)
- **Perubahan existing (sebelum Stage 2.5A, tetap dipertahankan utuh):**
  - `M src/index.css` (`+27` baris — perbaikan kontras ikon kalender `UI-REGRESSION-001`)
  - `M supabase/tests/financial_precision.sql` (`+5` baris — Stage 2.4C.3)
  - `M supabase/tests/monthly_report_rpc.sql` (`+6` baris — Stage 2.4C.4)
  - `M supabase/tests/net_balance_rpc.sql` (`+4` baris — Stage 2.4C.4)
  - `M supabase/tests/settlement_rpcs.sql` (`+3` baris — Stage 2.4C.4)
  - `?? STAGE-2.4C-DEPLOYMENT-READINESS.md` *(dokumen readiness dari Stage 2.4C)*
- **`git diff --check`:** Bersih (exit code `0`).

---

## 3. Authentication Test Results

Sumber teraudit: `src/features/auth/AuthProvider.tsx`, `src/features/auth/RouteGuards.tsx`, `src/features/settlements/pendingSettlementStorage.ts`, `src/features/settlements/useSettlements.ts`, `src/lib/queryClient.ts`.  
Suite uji: `src/features/auth/__tests__/AuthSessionIsolation.test.tsx` (`3 passed`) & `src/features/auth/__tests__/AuthRouting.test.tsx` (`5 passed`).

| # | Skenario Wajib | Status (Mocked Unit/Integration) | Bukti Pengujian |
|---|---|---|---|
| 1 | User belum login diarahkan ke `/login` | **PASS** | `AuthRouting.test.tsx`: redirect `/dashboard` → `/login?redirect=%2Fdashboard`. |
| 2 | Login berhasil mempertahankan session | **PASS** | `AuthSessionIsolation.test.tsx`: `getSession() = null` → `SIGNED_IN` memperbarui & mempertahankan `session` serta `user`, dan `unmount()` memanggil `subscription.unsubscribe()`. |
| 3 | Logout membersihkan cache React Query | **PASS** | `AuthSessionIsolation.test.tsx`: `signOut()` menghapus `['workspace', 'current']` & `['expenses', SPACE_ID]`. |
| 4 | Logout membersihkan settlement resolved | **PASS** | `AuthSessionIsolation.test.tsx`: entri `hadUncertainFailure: false` dihapus dari `sessionStorage` saat `signOut()`. |
| 5 | Settlement `hadUncertainFailure: true` dipertahankan untuk akun sama | **PASS** | `AuthSessionIsolation.test.tsx`: record `hadUncertainFailure: true` tetap tersimpan saat `signOut()` maupun setelah `NETWORK_ERROR`. |
| 6 | Pergantian User A → User B via `SIGNED_IN` tanpa `SIGNED_OUT` | **PASS** | `AuthSessionIsolation.test.tsx`: assertion eksplisit memverifikasi record resolved User A dihapus, sedangkan record `hadUncertainFailure: true` milik User A tetap utuh (`userId: USER_A`, `clientRequestId: userAReqId`, `hadUncertainFailure: true`) setelah User B login langsung. |
| 7 | Cache User A tidak boleh terbaca oleh User B | **PASS** | `AuthSessionIsolation.test.tsx`: `queryClient.clear()` membersihkan `['workspace', 'current']`, `['workspace', USER_A]`, dan `['reports', SPACE_ID]` saat transisi akun. |
| 8 | Pending settlement User A tidak boleh dipakai oleh User B | **PASS** | `AuthSessionIsolation.test.tsx`: `readPendingSettlementRecord(USER_B, SPACE_ID)` bernilai `null`; mutasi User B menghasilkan `userBReqId !== userAReqId` dan tidak menyentuh storage User A. |
| 9 | `TOKEN_REFRESHED` pada akun sama mempertahankan cache & pending settlement | **PASS** | `AuthSessionIsolation.test.tsx`: `TOKEN_REFRESHED` `USER_A → USER_A` mempertahankan `queryClient`, `sessionStorage`, dan channel Realtime tanpa reset. |
| 10 | Login kembali User A merekonsiliasi settlement uncertain | **PASS** | `AuthSessionIsolation.test.tsx`: setelah User A login ulang, `mutateAsync()` memanggil `fetchSettlements(SPACE_ID)`, mengembalikan row server dengan `client_request_id === userAReqId`, menandai `getWasIdempotentRetry() === true`, dan membersihkan storage. |

---

## 4. Workspace Test Results

Sumber teraudit: `src/features/workspace/workspaceService.ts`, `src/features/workspace/useWorkspace.ts`, `src/features/auth/RouteGuards.tsx`.  
Suite uji: `src/features/auth/__tests__/AuthRouting.test.tsx` (`5 passed`) & `src/features/workspace/__tests__/InviteAndNavigation.test.tsx` (`6 passed`).

| # | Skenario Wajib | Status | Bukti Pengujian |
|---|---|---|---|
| 1 | User tanpa workspace diarahkan ke `/onboarding` | **PASS** | `AuthRouting.test.tsx`: `fetchCurrentWorkspace` mengembalikan `null` → redirect ke `Onboarding Screen`. |
| 2 | Workspace 1 anggota diarahkan ke `/invite-partner` | **PASS** | `AuthRouting.test.tsx`: `isReady: false` (`1` member) → redirect ke `Invite Partner Screen`. |
| 3 | Workspace 2 anggota mengakses `/dashboard` | **PASS** | `AuthRouting.test.tsx`: `isReady: true` (`2` member) merender shell dashboard `Workspace Siap Digunakan (2/2 Anggota)`. |
| 4 | User tidak boleh mengakses workspace bukan miliknya | **PASS** | `workspaceService.ts` men-scope lookup ke `.eq('user_id', userId.trim())` & RLS DB; di `AuthRouting.test.tsx`, penolakan akses (`fetchCurrentWorkspace` reject) memblokir dashboard dan merender `WorkspaceErrorScreen` dengan kontrol `Coba Lagi` & `Logout`. |

---

## 5. Realtime Lifecycle Test Results

Sumber teraudit: `src/features/split-bill/WorkspaceRealtimeProvider.tsx`.  
Suite uji: `src/features/split-bill/__tests__/WorkspaceRealtimeAndHooks.test.tsx` (`16 passed`).

| # | Skenario Wajib | Status | Bukti Pengujian |
|---|---|---|---|
| 5 | Perubahan user membersihkan channel Realtime sebelumnya | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx` & `AuthSessionIsolation.test.tsx`: pergantian `USER_A → USER_B` memanggil `removeChannel` untuk channel lama, membuat channel baru, dan `USER_B → null` kembali ke `IDLE`. |
| 6 | Perubahan workspace mengganti channel sesuai context baru | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx`: `SPACE_A → SPACE_B` memanggil `removeChannel(firstChannel)` dan membuat channel `workspace-realtime:${SPACE_B}` dengan filter baru. |
| 7 | Context isolation pakai authenticated user & normalized space ID | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx`: `spaceId = "   "` tetap `IDLE` tanpa subscribe; `spaceId = "  ${SPACE_A}  "` dinormalisasi ke `workspace-realtime:${SPACE_A}`; user `null` tidak subscribe. |
| 8 | Event Realtime dengan `space_id` asing diabaikan | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx`: event `INSERT`/`UPDATE` pada `expenses` dan `settlements` ber-`space_id = SPACE_B` saat terhubung ke `SPACE_A` menghasilkan `0` pemanggilan `invalidateQueries`. |
| 9 | Callback dari subscription generasi lama diabaikan | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx`: memicu `subscribeCallbacks` dan `postgres_changes` handler pada channel generasi lama pasca-switch user tidak mengubah status baru maupun memicu `invalidateQueries`. |
| 10 | `CHANNEL_ERROR`, `TIMED_OUT`, dan `CLOSED` memicu reconnect sesuai backoff | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx` (fake timers): `CHANNEL_ERROR` (`2000ms`), `TIMED_OUT` (`4000ms`), dan `CLOSED` pasca-`SUBSCRIBED` (`2000ms` → `4000ms`) memicu backoff eksponensial + resync invalidation saat kembali `SUBSCRIBED`. |
| 11 | Reconnect tidak menciptakan channel duplikat | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx`: status error beruntun (`CLOSED` + `CHANNEL_ERROR`) sebelum timer selesai hanya menjadwalkan 1 attempt reconnect, dan StrictMode/rerender menjaga `active = created - removed = 1`. |
| 12 | Channel & timer dibersihkan saat user berganti atau unmount | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx` (fake timers): debounce timer (`100ms`) dan reconnect timer (`4000ms`) yang masih pending tidak mengeksekusi `invalidateQueries` maupun membuat channel baru setelah `USER_A → USER_B` atau `unmount()`. |
| 13 | Fallback polling 15 detik berhenti setelah status `SUBSCRIBED` | **PASS** | `WorkspaceRealtimeAndHooks.test.tsx` (fake timers): saat `CONNECTING`, polling 15 detik memicu fetch ulang; setelah `SUBSCRIBED`, maju `30000ms` tidak memicu fetch tambahan. |

---

## 6. Regression Gaps (Ditemukan & Ditutup pada Stage 2.5A)

1. **`AuthSessionIsolation.test.tsx`:** Belum menguji transisi login awal dari `session = null` ke `SIGNED_IN` dan pemanggilan `subscription.unsubscribe()` saat `AuthProvider` unmount.
2. **`AuthSessionIsolation.test.tsx`:** Belum menguji secara bersamaan saat direct switch `USER_A → USER_B` bahwa record `hadUncertainFailure: false` milik `USER_A` ikut dibersihkan, cache key `['workspace', USER_A]` dibersihkan, serta meng-assert struktur parsed `readPendingSettlementRecord(USER_A, SPACE_ID)` masih memiliki `hadUncertainFailure: true`.
3. **`AuthRouting.test.tsx`:** Belum memverifikasi query string `?redirect=%2Fdashboard` pada redirect `/login` maupun perilaku penolakan akses (`WorkspaceErrorScreen`) saat `fetchCurrentWorkspace` melempar error akses/otorisasi.
4. **`WorkspaceRealtimeAndHooks.test.tsx`:** Belum menguji normalisasi whitespace pada `spaceId` (`"   "` → `IDLE`, `"  ${SPACE_A}  "` → trimmed).
5. **`WorkspaceRealtimeAndHooks.test.tsx`:** Belum menguji pergantian user (`USER_A → USER_B → null`) langsung pada `WorkspaceRealtimeProvider` beserta pembatalan pending debounce timer.
6. **`WorkspaceRealtimeAndHooks.test.tsx`:** Belum secara eksplisit memicu callback dari channel generasi lama (`generation` guard) pasca pergantian context.
7. **`WorkspaceRealtimeAndHooks.test.tsx`:** Belum menguji status `CLOSED` pasca-`SUBSCRIBED` dengan backoff eksponensial (`2000ms` → `4000ms`), proteksi duplicate timer pada error beruntun, serta pembatalan pending reconnect + debounce timer saat `unmount()`.

---

## 7. Root Cause Setiap Kegagalan

- **Baseline Failures:** `0` kegagalan pada run baseline (`19/19 passed`).
- **Production Source Bugs:** `0` bug yang memerlukan perubahan production source pada `AuthProvider.tsx`, `RouteGuards.tsx`, `pendingSettlementStorage.ts`, `useSettlements.ts`, `workspaceService.ts`, `useWorkspace.ts`, atau `WorkspaceRealtimeProvider.tsx`.
- Seluruh temuan pada Stage 2.5A adalah celah cakupan pengujian regresi pada 3 file test, bukan cacat logika aplikasi.

---

## 8. File yang Berubah

**Diubah pada Stage 2.5A (khusus file test regresi):**
- `src/features/auth/__tests__/AuthSessionIsolation.test.tsx` (`+60/-2` baris)
- `src/features/auth/__tests__/AuthRouting.test.tsx` (`+38/-2` baris)
- `src/features/split-bill/__tests__/WorkspaceRealtimeAndHooks.test.tsx` (`+197/-0` baris)

**Perubahan pre-existing dari stage sebelumnya (tetap utuh, tidak diubah pada Stage 2.5A):**
- `src/index.css` (`+27` baris — `UI-REGRESSION-001`)
- `supabase/tests/financial_precision.sql` (`+5` baris)
- `supabase/tests/monthly_report_rpc.sql` (`+6` baris)
- `supabase/tests/net_balance_rpc.sql` (`+4` baris)
- `supabase/tests/settlement_rpcs.sql` (`+3` baris)
- `STAGE-2.4C-DEPLOYMENT-READINESS.md` *(untracked)*

*(Belum ada `git commit` maupun `git push`.)*

---

## 9. QC Results

Seluruh perintah dijalankan setelah edit final dan berakhir dengan **exit code `0`**:

1. `npm.cmd run typecheck` (`tsc --noEmit`): **PASS**
2. `npm.cmd run lint` (`eslint .`): **PASS**
3. `npm.cmd test` (`vitest run`): **PASS** — **`17 passed (17)`** test files, **`139 passed (139)`** tests (`0 failed`, `0 skipped`), termasuk:
   - `AuthSessionIsolation.test.tsx`: `3` tests passed
   - `AuthRouting.test.tsx`: `5` tests passed
   - `WorkspaceRealtimeAndHooks.test.tsx`: `16` tests passed
   - `InviteAndNavigation.test.tsx`: `6` tests passed
4. `npm.cmd run build` (`tsc -b && vite build`): **PASS** — `3046` modules transformed, built in `12.85s`
5. `git diff --check`: **PASS**

---

## 10. Migration & Database Integrity

- **Migration `0001`–`0009`:** `git diff --name-only HEAD -- supabase/migrations/` kosong (`0` perubahan).
- **SHA-256 `supabase/migrations/0009_financial_precision_cap.sql`:** `192A990AA1561CBEFE237C3382C994808D66F7DD173AF47391BED877BCA98D46` *(identik dengan baseline Stage 2.4C–2.4E)*.
- **Kelima SQL Test (`supabase/tests/*.sql`):** Tidak diubah dan tidak dihapus pada Stage 2.5A.
- **Eksekusi SQL ke Supabase:** **`0`** query, migration, reset, truncate, ataupun restore dijalankan selama Stage 2.5A.

---

## 11. Residual Risks

1. **Mocked Client vs Live Two-Account E2E:** Seluruh test Stage 2.5A dijalankan dengan Vitest + `jsdom` dan mock pada `@/lib/supabase` / service layer. Perilaku autentikasi multi-akun nyata (Supabase Auth cookie/localStorage cross-tab sync, RLS enforcement langsung dari JWT browser, dan event WebSocket Postgres Changes riil antar dua sesi browser terpisah) tetap memerlukan verifikasi E2E live pada environment Staging/preview.
2. **Normalisasi `userId` Prop Langsung di `WorkspaceRealtimeProvider`:** `AuthProvider` selalu menormalisasi `user.id` melalui `extractUserId()` sebelum meneruskannya lewat context, namun prop opsional `userId` jika dipanggil langsung oleh caller eksternal dengan string spasi (`"   "`) belum di-trim oleh `WorkspaceRealtimeProvider` (`spaceId` sudah di-trim). Risiko produksi rendah karena semua jalur route aplikasi memakai `AuthProvider` (`WorkspaceReadyRoute`).

---

## 12. Final Verdict

**`PASS WITH CONDITIONS`**

- **Status Teknis:** Seluruh 10 skenario Authentication, 4 skenario Workspace, dan 9 skenario Realtime Lifecycle (`24/24` assertion suite target, `139/139` total suite, `typecheck`, `lint`, `build`, `git diff --check`) **PASS**.
- **Kondisi:** Hasil ini membuktikan ketahanan logika aplikasi pada lingkungan unit/integration test dengan **mocked Supabase client**; belum mencakup eksekusi browser E2E dua akun riil terhadap Supabase Staging live.

**STATUS: WAITING FOR STAGE 2.5A REVIEW (Do not proceed to Stage 2.5B without approval).**
