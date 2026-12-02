# Panduan Setup Supabase Cloud — Shared Expense

Dokumen ini menjelaskan langkah menghubungkan aplikasi **Shared Expense** (frontend React di `localhost`) ke **Supabase Cloud** sebagai development database, menerapkan SQL migration Fase 1 melalui **Supabase SQL Editor**, serta memverifikasi schema, RLS, RPC, dan konfigurasi Authentication.

> [!IMPORTANT]
> Gunakan project Supabase Cloud khusus untuk aplikasi **Shared Expense**. Seluruh file migration hanya menyentuh schema `public` (8 tabel milik Shared Expense), mengaktifkan `pgcrypto` pada `extensions`, serta mendaftarkan trigger `on_auth_user_created` pada `auth.users` tanpa menghapus database, schema bawaan Supabase, ataupun hak akses tabel aplikasi lain.

---

## 1. Membuat Project di Supabase Cloud

1. Buka [Supabase Dashboard](https://supabase.com/dashboard) dan login ke akun Anda.
2. Klik **New Project**.
3. Pilih **Organization**, lalu isi detail project:
   - **Name**: misalnya `shared-expense-dev`
   - **Database Password**: buat password yang kuat dan simpan di password manager Anda.
   - **Region**: pilih region terdekat (disarankan **Southeast Asia (Singapore)** / `ap-southeast-1` untuk latensi rendah dari Indonesia).
4. Klik **Create new project** dan tunggu hingga proses provisioning selesai (status berubah menjadi aktif/hijau).

---

## 2. Mengambil Project URL dan Publishable Key

1. Di dalam project Supabase Anda, buka menu **Project Settings** (ikon roda gigi di sidebar kiri) → **API** / **Data API** & **API Keys**.
2. Catat dua nilai berikut:
   - **Project URL** (format: `https://<project-ref>.supabase.co`).
   - **Publishable Key** (pada tab **API Keys** → bagian *Publishable and secret keys*, gunakan **Publishable key** `sb_publishable_...`; jika tampilan project Anda memakai label legacy *anon public*, gunakan key publik tersebut pada variabel `VITE_SUPABASE_PUBLISHABLE_KEY`).

> [!CAUTION]
> **Jangan pernah** menyalin atau menaruh `secret` / `service_role` key ke dalam `.env.local` atau kode frontend mana pun. Frontend hanya boleh menggunakan **Publishable Key**.

---

## 3. Mengisi `.env.local`

1. Di root folder `D:\shared-expense`, salin file `.env.example` menjadi `.env.local`:
   ```powershell
   Copy-Item .env.example .env.local
   ```
2. Buka `.env.local` dan isi sesuai kredensial project Supabase Cloud Anda:
   ```env
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
   ```
3. Pastikan file `.env.local` tidak di-commit ke Git (sudah tercantum di `.gitignore`).
4. Jika dev server (`npm run dev`) sudah terlanjur berjalan, **restart** dev server agar Vite memuat nilai `.env.local` yang baru.

---

## 4. Urutan Menjalankan SQL Migration via Supabase SQL Editor

Buka menu **SQL Editor** di sidebar kiri Supabase Dashboard, klik **New query**, lalu jalankan ketiga file berikut **secara berurutan satu per satu** (tunggu masing-masing selesai dengan status *Success* sebelum lanjut ke file berikutnya):

1. **Migration 1 — Schema, `pgcrypto`, Constraints & Triggers**
   - File: `supabase/migrations/0001_initial_schema.sql`
   - Fungsi: memverifikasi/mengaktifkan ekstensi `pgcrypto` pada schema `extensions`, membuat 8 tabel inti (`profiles`, `shared_spaces`, `space_members`, `space_invitations`, `categories`, `expenses`, `expense_shares`, `settlements`), expression unique index `idx_categories_space_lower_name`, trigger kapasitas maksimal 2 anggota, dan constraint trigger integritas `expense_shares`.
2. **Migration 2 — Row Level Security (RLS) & Privileges**
   - File: `supabase/migrations/0002_rls_policies.sql`
   - Fungsi: mengaktifkan `ENABLE ROW LEVEL SECURITY` di seluruh 8 tabel privat, mencabut akses publik/anon/authenticated secara eksplisit per 8 tabel Shared Expense, memberikan hak `SELECT` ter-scope + `UPDATE (display_name)` pada `profiles`, membuat helper `is_space_member` & `shares_space_with_user`, serta membuat kebijakan RLS (termasuk RLS relasional `expense_shares`).
3. **Migration 3 — Auth Profile Trigger & Workspace/Invitation RPCs**
   - File: `supabase/migrations/0003_workspace_auth_rpcs.sql`
   - Fungsi: membuat trigger `on_auth_user_created` (`public.handle_new_user`), serta RPC `create_shared_space`, `update_shared_space_name`, `create_space_invitation`, `preview_space_invitation`, dan `accept_space_invitation`.

> [!NOTE]
> Jika suatu saat Anda menjalankan ulang script di project kosong yang sama atau menemui error, jangan gunakan perintah destruktif seperti `DROP SCHEMA public CASCADE`. Periksa pesan error spesifik dari SQL Editor.

---

## 5. Verifikasi Tabel, RLS, dan RPC

Setelah ketiga file migration sukses dijalankan, buka **New query** di Supabase SQL Editor dan jalankan query pemeriksaan read-only berikut:

### 5.1 Cek Ekstensi `pgcrypto`
```sql
SELECT e.extname, n.nspname AS schema_name
FROM pg_extension e
JOIN pg_namespace n ON n.oid = e.extnamespace
WHERE e.extname = 'pgcrypto';
```
Pastikan `schema_name` bernilai `extensions`.

### 5.2 Cek 8 Tabel dan Status RLS
```sql
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND c.relname IN (
    'profiles',
    'shared_spaces',
    'space_members',
    'space_invitations',
    'categories',
    'expenses',
    'expense_shares',
    'settlements'
  )
ORDER BY c.relname;
```
Pastikan seluruh **8 tabel** muncul dan seluruh kolom `rls_enabled` bernilai **`true`**.

### 5.3 Cek Privileges Role `anon` & `authenticated`
```sql
SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND table_name IN (
    'profiles',
    'shared_spaces',
    'space_members',
    'space_invitations',
    'categories',
    'expenses',
    'expense_shares',
    'settlements'
  )
ORDER BY table_name, grantee, privilege_type;
```
Pastikan:
- Role `anon` **tidak muncul** sama sekali (tidak punya akses tabel).
- Role `authenticated` memiliki `SELECT` (dan `UPDATE` pada `profiles`, terbatas pada kolom `display_name` di `information_schema.column_privileges`).

### 5.4 Cek Fungsi RPC & Trigger Auth
```sql
SELECT p.proname AS function_name,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_space_member',
    'shares_space_with_user',
    'handle_new_user',
    'create_shared_space',
    'update_shared_space_name',
    'create_space_invitation',
    'preview_space_invitation',
    'accept_space_invitation'
  )
ORDER BY p.proname;
```
Pastikan ke-8 fungsi muncul dengan `is_security_definer = true` dan `config = {search_path=}`.

Untuk memverifikasi trigger signup di `auth.users`:
```sql
SELECT trigger_name, event_manipulation, action_timing
FROM information_schema.triggers
WHERE event_object_schema = 'auth'
  AND event_object_table = 'users'
  AND trigger_name = 'on_auth_user_created';
```

---

## 6. Konfigurasi Authentication URL Configuration

Agar alur verifikasi email, undangan `/invite/:token`, dan reset password `/reset-password` kembali ke aplikasi localhost dengan benar:

1. Di Supabase Dashboard, buka **Authentication** → **URL Configuration**.
2. Atur **Site URL**:
   ```text
   http://localhost:5173
   ```
3. Pada bagian **Redirect URLs**, klik **Add URL** dan tambahkan:
   ```text
   http://localhost:5173/**
   ```
   *(Wildcard `/**` mengizinkan redirect ke `/dashboard`, `/invite/:token`, maupun `/reset-password` pada environment localhost. Saat deploy ke Vercel nanti, tambahkan juga domain produksi `https://domain-anda.vercel.app/**`.)*
4. Klik **Save**.

### Catatan Email Verification (Development)
- Di **Authentication** → **Providers** → **Email**:
  - Jika **Confirm email** dibiarkan aktif (**ON**), pengguna yang mendaftar harus mengklik tautan verifikasi di inbox email terlebih dahulu sebelum sesi login aktif (tautan undangan `/invite/:token` tetap diteruskan melalui `emailRedirectTo`).
  - Untuk pengujian lokal yang lebih cepat dengan dua akun dummy milik Anda sendiri, Anda dapat menonaktifkan **Confirm email** sementara di dashboard development, lalu mengaktifkannya kembali untuk produksi.

---

## 7. Menjalankan Frontend Lokal

Setelah seluruh langkah di atas selesai:

```powershell
npm run dev
```

Buka `http://localhost:5173` di browser dan verifikasi alur:
1. Registrasi User A → login → buat workspace → salin tautan undangan.
2. Registrasi/login User B di jendela browser lain (Incognito / browser berbeda) → buka tautan `/invite/:token` → terima undangan → kedua akun masuk ke Dashboard (2/2 anggota).
