# FASE 6B — STAGE 2.4C DEPLOYMENT READINESS REPORT (STAGE 2.4C.2 CLOSURE)

**Project:** Shared Expense  
**Repository:** `D:\shared-expense` (`branch: main`, `HEAD: 380b2a9`)  
**Target Environment:** Supabase Staging (`kxwswhwejtlarpjhnfcv`, PostgreSQL `17.12`)  
**Connection Target (Session Pooler):** `aws-1-ap-southeast-1.pooler.supabase.com:5432` (User: `postgres.kxwswhwejtlarpjhnfcv`, Database: `postgres`, SSL: `require`, Auth prompt: `-W`)  
**Target Migration:** `supabase/migrations/0009_financial_precision_cap.sql`  
**Audit Date:** 2026-12-03 (Asia/Jakarta)  
**Mode:** Strictly Read-Only Verification & Documentation Closure (NO Migration `0009` executed, NO SQL tests executed, NO DDL/DML, NO source/migration/test/backup edits)

---

## 1. Executive Summary

- **Verdict Kesiapan Saat Ini:** **`GO WITH CONDITIONS`** *(menunggu satu bukti eksekusi interaktif `-W` dari Anda untuk uji autentikasi & SSL Session Pooler port `5432`; belum meminta persetujuan deployment sampai Item 2 terverifikasi live)*.
- Status Tiga Penutupan Verifikasi Stage 2.4C.2:
  1. **TOC Reconciliation**: **SELESAI & TERBUKTI EMPIRIS** — Rekonsiliasi `149` (`pg_restore --list -v` / header archive) vs `142` (`pg_restore --list`) teridentifikasi tepat pada **7 entry metadata/database** bernomor `3947`–`3953`.
  2. **Session Pooler Authentication Test**: **PENDING EKSEKUSI INTERAKTIF `-W` OLEH PENGGUNA** — Konektivitas jaringan TCP ke `aws-1-ap-southeast-1.pooler.supabase.com:5432` telah terbukti berhasil (`TcpTestSucceeded: True`), namun verifikasi login PostgreSQL + `pg_stat_ssl` lewat `psql.exe -W` membutuhkan input password interaktif langsung di terminal lokal Anda.
  3. **SQL Test Status Clarification**: **SELESAI** — Kelima SQL test secara eksplisit diberi status terpisah: `Static Audit: PASS`, `Runtime Execution: NOT RUN`, dan `Runtime Verification: PENDING`.

---

## 2. Migration Audit (`supabase/migrations/0009_financial_precision_cap.sql`)

| Komponen Audit | Bukti Lokasi | Hasil Evaluasi |
| :--- | :--- | :--- |
| **Pre-flight Data Check** | `0009_financial_precision_cap.sql` L14–L102 | Blok `DO $$` memeriksa `public.expenses` (`<= 0 OR > 9007199254740991`), `public.expense_shares` (`< 0 OR > 9007199254740991`), `public.settlements` (`<= 0 OR > 9007199254740991`), serta agregat per anggota dalam `NUMERIC` (`paid`, `share`, `sent`, `recv`, `net_balance`). Jika ada pelanggaran, migration dibatalkan via `RAISE EXCEPTION` tanpa mengubah data historis. |
| **Table `CHECK` Constraints & Idempotency** | L105–L139 | Menambahkan `chk_expenses_total_amount_safe_js` (`CHECK (total_amount <= 9007199254740991)`), `chk_expense_shares_amount_safe_js` (`CHECK (share_amount <= 9007199254740991)`), dan `chk_settlements_amount_safe_js` (`CHECK (amount <= 9007199254740991)`). Menggunakan `IF NOT EXISTS` pada `pg_constraint` (idempotent) dan mempertahankan constraint `0001_initial_schema.sql` (`> 0` / `>= 0`). |
| **Batas Safe Integer vs `BIGINT`** | L16, L160–L161, L369–L370, L617–L618, L765–L767, L1006–L1007 | Konsisten menegakkan batas simetris `Number.MAX_SAFE_INTEGER` (`±9007199254740991`, `±(2^53 - 1)`) di dalam kolom PostgreSQL `BIGINT`. |
| **Re-definition 5 RPC & Signature** | `create_expense` (L142–L348), `update_expense` (L351–L595), `get_workspace_balance` (L598–L744), `create_settlement` (L747–L988), `get_monthly_report` (L992–L1382) | Parameter, default value, dan tipe `RETURNS` kompatibel penuh dengan `0004`, `0006`, `0007`, dan `0008`. |
| **Member Composition Compliance** | `0001` L57 & L185–L204; `0005` L54; `0009` L230, L462, L692/731, L926, L1070/1194 | **Terverifikasi Eksplisit:** Tidak ada validasi DB maupun frontend yang mewajibkan komposisi `owner + member`. `space_members_role_check` hanya memeriksa `role IN ('owner', 'member')`, trigger/RPC hanya mewajibkan tepat **2 anggota aktif dengan `user_id` berbeda**, dan `CASE WHEN m.role = 'owner' THEN 0 ELSE 1` hanya berfungsi sebagai pengurutan deterministik. Ketiga komposisi (`owner + member`, `owner + owner`, `member + member`) diterima penuh sesuai keputusan Fase 6B Stage 2. |
| **Security Posture (`SECURITY DEFINER`, `search_path`, `GRANT/REVOKE`)** | L155–L156/347–L348, L364–L365/594–L595, L612–L613/743–L744, L758–L759/987–L988, L1001–L1002/1381–L1382 | Seluruh 5 RPC memakai `SECURITY DEFINER`, `SET search_path = ''`, relasi schema-qualified `public.*` & `auth.uid()`, `REVOKE ALL ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated`, dan `public.is_space_member(...)`. |
| **Parent-First Locking & Trigger Integrity** | L185, L407/421, L814–L833 | Mutasi tetap mengunci `public.shared_spaces FOR UPDATE` lebih dahulu sebelum cek anggota & mutasi, menjaga trigger `0005` (`enforce_expense_shares_integrity`) dan idempotency `uq_settlements_space_request`. |
| **Lock Acquisition & Timeout Controls** | Eksekusi CLI Session Pooler | `ALTER TABLE ... ADD CONSTRAINT` meminta `ACCESS EXCLUSIVE` lock pada `expenses`, `expense_shares`, dan `settlements`. Eksekusi **wajib** memakai **`lock_timeout = '5s'`** dan **`statement_timeout = '30s'`**, `--single-transaction`, dan `-v ON_ERROR_STOP=1` agar auto-abort + rollback bila timeout terlampaui, diikuti verifikasi pasca-abort bahwa tidak ada transaksi setengah berhasil. |

---

## 3. Existing Data Compatibility, TOC Reconciliation & Session Pooler Test

### A. Read-Only Staging Database Verification (`kxwswhwejtlarpjhnfcv` via Management API)
1. **Tipe Kolom (`information_schema.columns`)**:
   - `expenses.total_amount`: `bigint`, `is_nullable = NO`
   - `expense_shares.share_amount`: `bigint`, `is_nullable = NO`
   - `settlements.amount`: `bigint`, `is_nullable = NO`
2. **Status Sebelum Migration `0009`**:
   - `pg_constraint`: Ketiga constraint `chk_*_safe_js` belum ada (`0` baris).
   - `pg_proc`: Seluruh 5 RPC mengembalikan `has_0009_cap = false`.
3. **Nilai Aktual & Pelanggaran Batas (`9007199254740991`)**:

| Tabel & Kolom Target | Jumlah Baris | Nilai Min | Nilai Max | Pelanggaran (`NULL` / Non-Valid / `> 9007199254740991`) | Status |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `expenses.total_amount` | `12` | `3000` | `105000` | `0` | **PASS** |
| `expense_shares.share_amount` | `24` | `0` | `52500` | `0` | **PASS** |
| `settlements.amount` | `4` | `3000` | `13000` | `0` | **PASS** |

4. **Integritas Relasional & Komposisi**:
   - Konsistensi `expenses` vs `expense_shares`: `0` inkonsistensi (`2` shares/expense aktif, `SUM(share_amount) = total_amount`).
   - Agregat per anggota (`NUMERIC`): `0` pelanggaran.
   - Workspace aktif di `public.space_members`: `two_member_workspaces = 1`, `non_two_member_workspaces = 0`.
   - Dukungan komposisi `owner+member`, `owner+owner`, `member+member` telah terverifikasi lintas DB dan frontend.

### B. Rekonsiliasi Empiris TOC Archive (`shared-expense-public-retry-01.dump`)

Bukti mentah tersimpan di `D:\Backups\shared-expense\staging\20261203-043641Z\toc-raw.txt` dan `D:\Backups\shared-expense\staging\20261203-043641Z\toc-verbose.txt` tanpa memodifikasi `.dump`:
- **File**: `D:\Backups\shared-expense\staging\20261203-043641Z\shared-expense-public-retry-01.dump` (`120,721` bytes)
- **SHA-256**: `7772D81CEF4BD82BDEE2586B8F033A602273AE7720474FC272C697630D657301`
- **Baris Header TOC**: `;     TOC Entries: 149` (`Archive created at 2026-12-03 13:55:57`, `Format: CUSTOM`, `Dump Version: 1.16-0`, `Dumped from database version: 17.12`, `Dumped by pg_dump version: 17.12`)
- **Hasil Penghitungan Tanpa Filter**:
  - `pg_restore.exe --list` (default): `157` total baris (`15` baris komentar `;` header + `142` entry bernomor `^\d+;\s+` + `0` baris kosong).
  - `pg_restore.exe --list -v` (verbose): **`149` entry bernomor** (`VERB_COUNT=149`, cocok 100% dengan header `;     TOC Entries: 149`).
- **Identifikasi Pasti Sumber Selisih `7` Entry (`149 - 142 = 7`)** *(diverifikasi langsung via diff `--list -v` vs `--list`)*:
  Ketujuh entry berikut tercatat dalam archive TOC dan muncul di `--list -v`, namun secara default tidak dicetak oleh `pg_restore --list` tanpa `-v` (karena merupakan entry metadata/properti tingkat database `postgres` yang ditandai `SECTION_PRE_DATA`/internal metadata non-objek-schema-`public` untuk skip di `--list` standar):
  1. `3947; 0 0 ENCODING - ENCODING `
  2. `3948; 0 0 STDSTRINGS - STDSTRINGS `
  3. `3949; 0 0 SEARCHPATH - SEARCHPATH `
  4. `3950; 1262 5 DATABASE - postgres postgres`
  5. `3951; 0 0 COMMENT - DATABASE postgres postgres`
  6. `3952; 0 0 ACL - DATABASE postgres postgres`
  7. `3953; 0 0 DATABASE PROPERTIES - postgres postgres`

*(Catatan fakta: `461` s.d. `3956` dsb. tetap muncul dengan total tepat `142` entry bernomor pada `--list`, ditambah tepat `7` entry `3947`–`3953` di atas = `149` TOC Entries keseluruhan dalam archive).*

### C. Verifikasi Autentikasi Session Pooler (`psql.exe -W`)
- **Parameter Target**:
  - Host: `aws-1-ap-southeast-1.pooler.supabase.com`
  - Port: `5432` (**Session Pooler**; bukan Transaction Pooler `6543`)
  - Username: `postgres.kxwswhwejtlarpjhnfcv`
  - Database: `postgres`
  - SSL Mode: `require`
  - Auth: Prompt interaktif `-W` (dilarang mencetak/menyimpan password)
- **Status Saat Ini**:
  - Uji koneksi TCP port `5432`: **PASS** (`Test-NetConnection aws-1-ap-southeast-1.pooler.supabase.com -Port 5432` -> `TcpTestSucceeded: True`).
  - Uji autentikasi + SSL (`psql -W` read-only): **PENDING USER EXECUTION** — Jalankan satu perintah read-only di terminal lokal Anda dengan prompt password `-W`:
    ```powershell
    $env:PGSSLMODE = "require"
    & "D:\Tools\PostgreSQL\17\bin\psql.exe" `
      -h aws-1-ap-southeast-1.pooler.supabase.com `
      -p 5432 `
      -U postgres.kxwswhwejtlarpjhnfcv `
      -d postgres `
      -W `
      -c "SELECT current_database() AS database_name, current_user AS active_user, current_setting('server_version') AS server_version, ssl, version AS ssl_version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();"
    ```

---

## 4. SQL Test Audit (5 File Suite — Klarifikasi Status)

| File SQL Test | Bukti Cakupan & Kebersihan Transaksi | Static Audit | Runtime Execution | Runtime Verification |
| :--- | :--- | :---: | :---: | :---: |
| [`supabase/tests/financial_precision.sql`](file:///D:/shared-expense/supabase/tests/financial_precision.sql) | `BEGIN;` (L6) .. `ROLLBACK;` (L412); `RESET ROLE;` di seluruh blok auth. Menguji `9007199254740991`, `-9007199254740991`, penolakan `9007199254740992` + string 20 digit di RPC & `CHECK`, overflow agregat `2 x 5000000000000000`, dan keamanan RPC. | **PASS** | **NOT RUN** | **PENDING** |
| [`supabase/tests/net_balance_rpc.sql`](file:///D:/shared-expense/supabase/tests/net_balance_rpc.sql) | `BEGIN;` (L6) .. `ROLLBACK;` (L387); `RESET ROLE;` konsisten. Test 10 (L333–L384) memakai 2 expense `5000000000000000` (`2500000000000000` + `2500000000000000`) -> agregat `>= 10000000000000000 > 9007199254740991`. | **PASS** | **NOT RUN** | **PENDING** |
| [`supabase/tests/monthly_report_rpc.sql`](file:///D:/shared-expense/supabase/tests/monthly_report_rpc.sql) | `BEGIN;` (L6) .. `ROLLBACK;` (L460); `RESET ROLE;` konsisten. Test 5 (L403–L457) memakai `Huge 1` + `Huge 2` masing-masing `5000000000000000` di `2026-06` (`v_cat_food`). | **PASS** | **NOT RUN** | **PENDING** |
| [`supabase/tests/settlement_rpcs.sql`](file:///D:/shared-expense/supabase/tests/settlement_rpcs.sql) | `BEGIN;` (L6) .. `ROLLBACK;` (L510); `RESET ROLE;` di Test 1–6. Menguji partial/full settlement, idempotency, guards, reversal, access control, dan `supabase_realtime`. | **PASS** | **NOT RUN** | **PENDING** |
| [`supabase/tests/expense_integrity_trigger_test.sql`](file:///D:/shared-expense/supabase/tests/expense_integrity_trigger_test.sql) | `BEGIN;` (L7) .. `ROLLBACK;` (L154); `SET CONSTRAINTS ALL DEFERRED/IMMEDIATE`. Precondition L19–L28 (`>= 1` workspace 2-member) terpenuhi oleh Staging (`two_member_workspaces = 1`). | **PASS** | **NOT RUN** | **PENDING** |

*(Catatan: Kelima skrip SQL test di atas **belum pernah dijalankan secara runtime** di Staging dan baru dapat dinyatakan lulus runtime setelah Migration `0009` dan eksekusi rollback-nya dijalankan pada tahap deployment yang disetujui nanti).*

---

## 5. Deployment Sequence (Rencana Eksekusi Saat Disetujui Nanti)

> **Catatan:** Jangan dijalankan sebelum mendapat persetujuan eksplisit pengguna setelah Item 2 (Session Pooler auth test) selesai. Seluruh eksekusi `psql` wajib melalui **Session Pooler** (`aws-1-ap-southeast-1.pooler.supabase.com`, port `5432`, user `postgres.kxwswhwejtlarpjhnfcv`, `sslmode=require`, `-W`) — dilarang memakai Transaction Pooler port `6543`.

1. **Fresh Pre-Deployment & Backup Verification**:
   - Pastikan `git status --short` bersih pada commit `380b2a9`, verifikasi ulang SHA-256 backup (`7772D81CEF4BD82BDEE2586B8F033A602273AE7720474FC272C697630D657301`), serta jalankan query read-only Staging (`04_precision_check`, `02_check_0009_constraints`, `03_check_0009_rpcs`, struktur kolom).
   - Jika terdapat perubahan data/schema di Staging sejak waktu backup `2026-12-03 13:55:57`, **buat backup baru di folder timestamp UTC baru** (jangan pernah menimpa backup `20261203-043641Z`).
2. **Atomic Migration Execution dengan Lock & Statement Timeout**:
   - Tetapkan parameter timeout:
     - `PGOPTIONS="-c lock_timeout=5s -c statement_timeout=30s"`
     - `PGSSLMODE="require"`
   - Jalankan [`supabase/migrations/0009_financial_precision_cap.sql`](file:///D:/shared-expense/supabase/migrations/0009_financial_precision_cap.sql) via `psql.exe` dengan `--single-transaction` dan `-v ON_ERROR_STOP=1`:
     ```powershell
     $env:PGSSLMODE = "require"
     $env:PGOPTIONS = "-c lock_timeout=5s -c statement_timeout=30s"
     & "D:\Tools\PostgreSQL\17\bin\psql.exe" `
       -h aws-1-ap-southeast-1.pooler.supabase.com `
       -p 5432 `
       -U postgres.kxwswhwejtlarpjhnfcv `
       -d postgres `
       -v ON_ERROR_STOP=1 `
       --single-transaction `
       -W `
       -f "D:\shared-expense\supabase\migrations\0009_financial_precision_cap.sql"
     ```
   - Jika `lock_timeout` (`5s`), `statement_timeout` (`30s`), atau `DO $$` pre-flight gagal, seluruh transaksi otomatis abort + rollback; lakukan verifikasi `pg_constraint` & `pg_proc` untuk memastikan 0 transaksi setengah berhasil.
3. **Post-Migration Verification (Read-Only)**:
   - Verifikasi ke-3 `CHECK` constraint (`chk_expenses_total_amount_safe_js`, `chk_expense_shares_amount_safe_js`, `chk_settlements_amount_safe_js`), ke-5 RPC (`has_0009_cap = true`, `SECURITY DEFINER = true`, `[search_path=""]`), dan `supabase_realtime`.
4. **SQL Test Execution (Non-Destructive `BEGIN ... ROLLBACK`)**:
   - Jalankan kelima file SQL test berurutan via Session Pooler (`port 5432`, `-v ON_ERROR_STOP=1`, `-W`), pastikan semua `NOTICE: PASS ...` tercetak dan jumlah baris tabel tetap identik sesudah `ROLLBACK`.
5. **Application Smoke Testing**:
   - Uji UI Staging end-to-end termasuk batas `9007199254740991`, penolakan `9007199254740992`, settlement idempotency & reversal, monthly report & CSV, serta auth session isolation.

---

## 6. Rollback Strategy

### A. Keterbatasan Rollback DDL PostgreSQL
- DDL PostgreSQL (`ALTER TABLE`, `CREATE OR REPLACE FUNCTION`) hanya transaksional **sebelum `COMMIT`**; setelah committed tidak ada auto-undo dan definisi RPC lama pada `pg_proc` tertimpa.

### B. Urutan Pemulihan Terkendali
1. **Saat Kegagalan Eksekusi**: `--single-transaction -v ON_ERROR_STOP=1` otomatis melakukan `ROLLBACK`. Verifikasi ulang `pg_constraint` & `pg_proc`.
2. **Pilihan Pertama Pasca-Commit (Primary) — Targeted Down-Migration Setelah Evaluasi Regresi**:
   - `DROP CONSTRAINT IF EXISTS` ketiga constraint `chk_*_safe_js` dan terapkan ulang definisi fungsi asli dari `0004`, `0006`, `0007`, dan `0008` pada commit `380b2a9` dalam satu transaksi (`--single-transaction`, `lock_timeout=5s`, `statement_timeout=30s`), tanpa menghapus data aplikasi baru.
3. **Pilihan Kedua (Last Resort) — Full Restore dari Logical Backup (`shared-expense-public-retry-01.dump`)**:
   - **PERINGATAN KRITIS**: `pg_restore --clean --if-exists` menghapus & menimpa objek/data `public`, menghilangkan seluruh data `public` yang tercipta setelah `2026-12-03 13:55:57`, dan tidak memulihkan `auth`, `storage` object bytes, `extensions`, `vault`, global roles, Edge Functions, dan secrets.
   - Hanya boleh dilakukan setelah: (1) persetujuan eksplisit pengguna, (2) verifikasi ulang SHA-256 & `pg_restore --list`, (3) evaluasi dampak kehilangan data, dan (4) uji coba pada database terpisah bila memungkinkan.

---

## 7. Risk Assessment

| Risiko | Dampak | Kemungkinan | Mitigasi |
| :--- | :---: | :---: | :--- |
| **Autentikasi & SSL Session Pooler (`psql -W`) Belum Dibuktikan Runtime** | Sedang | Rendah | Jalankan uji `SELECT ... FROM pg_stat_ssl` via `psql.exe -W` ke `aws-1-ap-southeast-1.pooler.supabase.com:5432` sebelum menyetujui deployment `0009`. |
| **Kontensi Lock Saat `ALTER TABLE ADD CONSTRAINT`** | Sedang | Rendah | Gunakan `lock_timeout = '5s'`, `statement_timeout = '30s'`, `--single-transaction`, dan `-v ON_ERROR_STOP=1`, plus cek pasca-abort. |
| **Kehilangan Data Akibat `pg_restore --clean --if-exists`** | Tinggi | Rendah | Gunakan Targeted Down-Migration sebagai rollback pertama; Full Restore hanya opsi terakhir dengan 4 prasyarat ketat. |
| **Drift Data Antara Pre-Flight & Eksekusi** | Sedang | Rendah | Ulangi read-only check sesaat sebelum `0009`; buat backup timestamp baru bila data berubah sejak `2026-12-03 13:55:57`. |

---

## 8. Pre-deployment Checklist (Fresh Execution Requirements)

1. [x] **Verifikasi Git**: Branch `main`, HEAD `380b2a9`, 0 perubahan pada `src/`, `0001`–`0009`, dan kelima SQL test.
2. [x] **Verifikasi Backup SHA-256 & TOC**: `shared-expense-public-retry-01.dump` (`7772D81CEF4BD82BDEE2586B8F033A602273AE7720474FC272C697630D657301`), rekonsiliasi TOC `149` (`--list -v`) vs `142` (`--list`) terbukti pada `3947`–`3953`. *(Buat backup baru di folder timestamp berbeda jika data Staging berubah sejak `2026-12-03 13:55:57` sebelum eksekusi `0009`)*.
3. [x] **Financial Precision Check (Audit Stage 2.4C)**: `0` pelanggaran; *(ulangi sekali lagi tepat sebelum eksekusi `0009`)*.
4. [x] **Verifikasi Migration `0009` Belum Aktif**: `0` constraint `chk_*_safe_js` dan `has_0009_cap = false` pada kelima RPC.
5. [x] **Verifikasi Struktur Database**: Tipe `bigint`, RLS aktif, `supabase_realtime`, komposisi member 2 anggota valid (`owner+member`, `owner+owner`, `member+member`).
6. [ ] **Verifikasi Koneksi & Autentikasi SSL Session Pooler (`psql -W`)**: Port `5432` TCP sudah lulus; menunggu bukti eksekusi `SELECT current_database(), current_user, server_version, pg_stat_ssl` menggunakan `psql.exe -W` oleh pengguna.
7. [ ] **Verifikasi Parameter Timeout saat Eksekusi**: `PGOPTIONS="-c lock_timeout=5s -c statement_timeout=30s"`, `--single-transaction`, `-v ON_ERROR_STOP=1`.
8. [ ] **Persetujuan Eksplisit Pengguna**: Diminta hanya setelah Checklist #6 (autentikasi SSL Session Pooler) lulus.

---

## 9. GO / NO-GO Recommendation

### **FINAL VERDICT SAAT INI: `GO WITH CONDITIONS`**

Penutupan **Item 1 (TOC Reconciliation)** dan **Item 3 (SQL Test Status Clarification)** telah **PASS**. Untuk menutup **Item 2 (Session Pooler Authentication Test)** sebelum meminta persetujuan deployment Migration `0009`, silakan jalankan perintah `psql.exe -W` read-only pada Bagian 3C di terminal lokal Anda dan bagikan output tabel hasilnya (tanpa password).
