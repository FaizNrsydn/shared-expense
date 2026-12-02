# PRODUCT REQUIREMENTS DOCUMENT (PRD)
# SHARED EXPENSE — Personal Shared Expense & Split Bill Tracker

**Product Version:** 1.0  
**Document Status:** Final MVP Specification  
**Platform:** Web Application  
**Target Users:** 2 People  
**Primary Language:** Indonesian  
**Currency:** Indonesian Rupiah (IDR)  
**Frontend:** React + TypeScript + Vite  
**Styling:** Tailwind CSS  
**Backend:** Supabase  
**Database:** PostgreSQL  
**Authentication:** Supabase Auth  
**Deployment Target:** Vercel

---

# 1. PRODUCT OVERVIEW

## 1.1 Product Description

Shared Expense adalah aplikasi web untuk mencatat, mengelola, dan menghitung pengeluaran bersama antara dua orang.

Aplikasi memungkinkan kedua pengguna mencatat transaksi pengeluaran, menentukan siapa yang membayar, membagi tanggung jawab pengeluaran secara otomatis, serta mengetahui saldo utang masing-masing secara real-time.

Sistem menggunakan metode **Net Balance** sebagai mekanisme utama perhitungan keuangan.

Dengan metode ini, pengeluaran yang dibayar secara bergantian otomatis saling mengurangi kewajiban kedua pengguna. Pengguna tidak perlu mencatat pelunasan setiap kali salah satu orang membayar pengeluaran bersama.

Pelunasan hanya dicatat ketika benar-benar terjadi perpindahan uang dari satu pengguna kepada pengguna lainnya.

## 1.2 Problem Statement

Dalam aktivitas sehari-hari, dua orang sering melakukan pengeluaran bersama seperti:

- Makan dan minum.
- Belanja kebutuhan.
- Transportasi.
- Liburan.
- Tagihan bersama.
- Aktivitas hiburan.

Permasalahan muncul ketika pembayaran dilakukan secara bergantian.

Pengguna harus menghitung secara manual:
1. Siapa yang sudah membayar.
2. Berapa bagian pengeluaran masing-masing.
3. Berapa utang yang masih tersisa.
4. Apakah pembayaran berikutnya mengurangi utang sebelumnya.
5. Berapa jumlah yang perlu dibayarkan untuk menyeimbangkan pengeluaran.

Shared Expense bertujuan menghilangkan perhitungan manual tersebut melalui pencatatan transaksi dan kalkulasi otomatis.

## 1.3 Product Vision

Membangun aplikasi pencatatan pengeluaran bersama yang sederhana, transparan, mudah digunakan, dan mampu menghitung kewajiban finansial dua orang secara otomatis.

**Core principle:**

"Just record who paid. The system calculates who owes whom."

---

# 2. PRODUCT GOALS

Tujuan utama MVP:

1. Memungkinkan dua pengguna memiliki satu ruang keuangan bersama.
2. Memungkinkan kedua pengguna mencatat pengeluaran.
3. Menyediakan pembagian pengeluaran otomatis 50:50.
4. Menyediakan pembagian pengeluaran custom.
5. Menghitung saldo utang menggunakan Net Balance.
6. Mencatat pembayaran utang secara sebagian maupun penuh.
7. Menampilkan riwayat pengeluaran dan pembayaran.
8. Menyediakan laporan pengeluaran bulanan.
9. Menyimpan data secara online sehingga kedua pengguna dapat mengakses data yang sama dari perangkat berbeda.

## 2.1 Success Metrics

MVP dianggap berhasil apabila:

- Dua pengguna dapat menggunakan satu workspace bersama.
- Pengeluaran baru langsung memperbarui saldo.
- Pembayaran bergantian otomatis mengurangi atau membalik saldo utang.
- Settlement sebagian memperbarui saldo dengan benar.
- Laporan bulanan menampilkan angka yang sesuai dengan transaksi.
- Data tetap tersimpan setelah logout dan login.
- Pengguna tidak perlu menghitung utang secara manual.

---

# 3. TARGET USERS

## 3.1 User Roles

Aplikasi hanya memiliki dua anggota dalam satu shared workspace.

**User A — Workspace Owner**
- Membuat akun.
- Membuat shared workspace.
- Mengundang pengguna kedua.
- Mencatat pengeluaran.
- Melihat laporan.
- Mencatat settlement.

**User B — Workspace Member**
- Membuat akun atau login.
- Bergabung menggunakan invitation link.
- Mencatat pengeluaran.
- Melihat seluruh transaksi.
- Melihat saldo utang.
- Mencatat settlement.
- Melihat laporan.

Kedua pengguna memiliki hak akses yang setara terhadap transaksi keuangan setelah bergabung.

Workspace Owner hanya memiliki tanggung jawab administratif dalam pembuatan ruang, bukan hak eksklusif terhadap uang atau data transaksi.

## 3.2 Shared Access

Kedua pengguna:
- Memiliki akun masing-masing.
- Memiliki email dan password masing-masing.
- Mengakses satu database workspace bersama.
- Melihat transaksi yang sama.
- Dapat menambahkan transaksi.
- Dapat melihat perubahan saldo secara otomatis.

Pengguna yang bukan anggota workspace tidak boleh mengakses data tersebut.

---

# 4. MVP FEATURE SCOPE

## 4.1 Authentication

Fitur:
- Register.
- Login.
- Logout.
- Session persistence.
- Forgot password.
- Password reset.
- Email verification.

Acceptance criteria:

1. Pengguna dapat mendaftar menggunakan email dan password.
2. Pengguna dapat login menggunakan akun terdaftar.
3. Session tetap aktif ketika halaman di-refresh.
4. Pengguna yang belum login diarahkan ke halaman authentication.
5. Pengguna dapat logout.
6. Pengguna tidak dapat mengakses workspace milik pengguna lain.

## 4.2 Shared Workspace

Fitur:
- Create workspace.
- Generate invitation link.
- Join workspace.
- Display workspace members.
- Workspace capacity validation.

Ketentuan:

- Satu workspace hanya memiliki dua anggota aktif.
- Satu pengguna hanya boleh tergabung dalam satu workspace aktif pada MVP.
- Pengguna pertama menjadi owner.
- Pengguna kedua menjadi member.
- Invitation link hanya dapat digunakan satu kali.
- Invitation link memiliki masa berlaku.
- Workspace tidak dapat diakses pengguna di luar anggota.

Flow:

1. User A membuat workspace.
2. Sistem menyimpan workspace.
3. Sistem menghasilkan invitation link.
4. User A membagikan link kepada User B.
5. User B login atau registrasi.
6. User B menerima undangan.
7. Sistem memvalidasi token.
8. User B bergabung.
9. Workspace aktif dan menampilkan dua anggota.

## 4.3 Expense Management

Fitur utama untuk mencatat pengeluaran bersama.

### Input Fields

| Field | Type | Required |
|---|---|---|
| Expense Name | Text | Yes |
| Amount | Integer / IDR | Yes |
| Expense Date | Date | Yes |
| Category | Select | Yes |
| Paid By | User Select | Yes |
| Split Type | Equal / Custom | Yes |
| Note | Textarea | No |

### Expense Categories

Default categories:

1. Food & Drinks.
2. Transportation.
3. Shopping.
4. Bills.
5. Entertainment.
6. Travel.
7. Others.

Kategori dapat dikelola melalui Settings. Kategori yang sudah digunakan tidak boleh dihapus secara permanen jika masih direferensikan transaksi.

### Split Type A: Equal Split

Default pembagian adalah 50:50.

Contoh:

Total pengeluaran: Rp100.000.

- User A: Rp50.000.
- User B: Rp50.000.

### Split Type B: Custom Split

Pengguna dapat menentukan nominal bagian masing-masing.

Contoh:

Total pengeluaran: Rp100.000.

- User A: Rp70.000.
- User B: Rp30.000.

Validasi:

- Total kedua bagian harus sama dengan total pengeluaran.
- Nominal bagian tidak boleh negatif.
- Nominal harus berupa bilangan bulat Rupiah.
- Total transaksi harus lebih besar dari nol.

### Expense Actions

- Add expense.
- View expense.
- Edit expense.
- Delete expense.

Delete menggunakan soft delete agar riwayat dan integritas data tetap terjaga.

Setiap perubahan transaksi harus menghitung ulang net balance.

---

# 5. CORE FINANCIAL ENGINE — NET BALANCE

Bagian ini merupakan fitur terpenting dan harus menjadi prioritas utama dalam implementasi.

## 5.1 Financial Logic

Sistem tidak menghitung utang secara terpisah untuk setiap transaksi.

Sistem mengakumulasi seluruh pengeluaran dan pembagian kedua pengguna untuk menghasilkan satu saldo bersih.

Setiap transaksi pengeluaran baru otomatis memengaruhi saldo.

Jika User A membayar pengeluaran, bagian User B menjadi tambahan kewajiban User B kepada User A.

Jika User B membayar pengeluaran, bagian User A menjadi pengurang kewajiban User B kepada User A.

## 5.2 Net Balance Formula

Untuk setiap pengguna:

Net Balance = Total Expenses Paid - Total Expense Shares + Total Settlements Sent - Total Settlements Received.

Interpretasi:

- Positive balance: pengguna berhak menerima uang.
- Negative balance: pengguna harus membayar uang.
- Zero balance: kedua pengguna sudah seimbang.

Saldo kedua pengguna harus selalu berjumlah nol.

Rumus harus dihitung dari transaksi yang aktif, bukan dari angka saldo manual yang berpotensi tidak sinkron.

## 5.3 Required Example Scenario

Skenario berikut wajib dijadikan pengujian utama.

**Transaction 1 — Monday**

User A membayar makan sebesar Rp100.000.

Split:
- User A: Rp50.000.
- User B: Rp50.000.

Hasil:
- User A balance: +Rp50.000.
- User B balance: -Rp50.000.

User B berutang Rp50.000 kepada User A.

**Transaction 2 — Tuesday**

User B membayar kopi sebesar Rp40.000.

Split:
- User A: Rp20.000.
- User B: Rp20.000.

Perhitungan:
- User B sebelumnya memiliki utang Rp50.000.
- User B membayar pengeluaran bersama Rp40.000.
- Bagian User A dalam pengeluaran baru adalah Rp20.000.
- Utang User B berkurang Rp20.000.

Hasil:
- User A balance: +Rp30.000.
- User B balance: -Rp30.000.

**Final result: User B masih berutang Rp30.000 kepada User A.**

PENTING:

Pengeluaran kopi tersebut BUKAN settlement.

Pengeluaran kopi adalah transaksi baru yang secara otomatis mengompensasikan kewajiban sebelumnya.

Tidak boleh meminta pengguna mencatat pembayaran utang manual untuk transaksi yang dibayar bergantian.

## 5.4 Additional Scenario — Balance Reversal

Skenario:

1. A membayar makan Rp100.000, split 50:50.
2. B berutang Rp50.000 kepada A.
3. B membayar belanja Rp120.000, split 50:50.

Transaksi kedua memberikan bagian A sebesar Rp60.000.

Hasil akhir:
- Utang B sebesar Rp50.000 terkompensasi.
- Tersisa saldo Rp10.000.
- A sekarang berutang Rp10.000 kepada B.

Sistem harus mampu membalik arah utang secara otomatis.

Jangan membatasi saldo agar tidak pernah melewati nol.

## 5.5 Balance Display

Dashboard harus menampilkan satu kesimpulan yang mudah dipahami.

Contoh:

"YOU OWE"

Rp30.000

You need to pay User A.

Atau:

"YOU ARE OWED"

Rp30.000

User B needs to pay you.

Jika saldo nol:

"ALL SET"

You and User B are financially balanced.

Nama pengguna harus diambil dari profil masing-masing.

---

# 6. SETTLEMENT MANAGEMENT

Settlement adalah pencatatan perpindahan uang yang benar-benar terjadi antarpengguna.

Settlement berbeda dari pengeluaran bersama.

## 6.1 Settlement Features

- View outstanding balance.
- Record partial payment.
- Record full payment.
- View settlement history.
- View remaining debt.
- Reverse an incorrectly recorded settlement with reason.

## 6.2 Settlement Rules

1. Settlement hanya dapat dicatat jika benar-benar terjadi transfer uang.
2. Pembayar settlement harus merupakan pihak yang sedang memiliki kewajiban membayar.
3. Penerima harus merupakan pihak yang berhak menerima.
4. Nominal harus lebih besar dari nol.
5. Nominal tidak boleh melebihi utang berjalan.
6. Settlement tidak dihitung sebagai pengeluaran baru.
7. Settlement mengurangi saldo utang secara otomatis.
8. Settlement tidak boleh terduplikasi karena double submission.
9. Settlement yang sudah tercatat tidak diedit atau dihapus secara langsung. Koreksi dilakukan melalui reversal dengan alasan yang tercatat.

## 6.3 Partial Settlement Example

Utang awal B kepada A: Rp100.000.

| Settlement | Amount | Remaining Debt |
|---|---:|---:|
| Initial | - | Rp100.000 |
| Payment 1 | Rp30.000 | Rp70.000 |
| Payment 2 | Rp20.000 | Rp50.000 |
| Payment 3 | Rp50.000 | Rp0 |

Status:
- Unpaid.
- Partially Paid.
- Fully Paid.

Status ini berlaku terhadap saldo utang bersih saat ini, bukan status masing-masing transaksi pengeluaran.

## 6.4 Settlement UI

Halaman settlement menampilkan:

- Current debtor.
- Current creditor.
- Total outstanding debt.
- Input payment amount.
- Payment date.
- Optional note.
- Remaining balance preview.
- Confirmation modal.

Settlement harus divalidasi dan disimpan secara atomik di database untuk mencegah pembayaran ganda atau nominal yang melebihi utang ketika dua pengguna melakukan aksi bersamaan.

---

# 7. MONTHLY REPORT

Laporan bulanan menampilkan ringkasan aktivitas keuangan.

## 7.1 Report Components

1. Total monthly expenses.
2. Total transaction count.
3. Expenses paid by User A.
4. Expenses paid by User B.
5. Expense share of User A.
6. Expense share of User B.
7. Category breakdown.
8. Monthly settlement activity.
9. Current outstanding balance.

## 7.2 Monthly Filters

Pengguna dapat memilih:
- Month.
- Year.

Default adalah bulan berjalan.

## 7.3 Report Calculation Rules

PENTING:

Pengeluaran dan settlement harus dihitung secara terpisah.

Pengeluaran menggunakan `expense_date`.

Settlement menggunakan `settled_at`.

Settlement tidak boleh dimasukkan ke total monthly expenses.

Current outstanding balance tetap menggunakan seluruh transaksi aktif sejak awal penggunaan aplikasi, bukan hanya transaksi pada bulan yang sedang dipilih.

## 7.4 Visualization

Gunakan:
- Bar chart untuk perbandingan pengeluaran.
- Donut chart untuk kategori.
- Summary cards untuk total.
- Transaction list untuk detail.

Gunakan Recharts atau library visualisasi React yang sesuai.

---

# 8. APPLICATION PAGES & ROUTING

## 8.1 Public Pages

`/login`

Login page.

`/register`

Registration page.

`/forgot-password`

Password recovery.

`/invite/:token`

Invitation acceptance.

## 8.2 Protected Pages

`/dashboard`

Financial overview.

`/expenses`

Expense history.

`/expenses/new`

Create expense.

`/expenses/:id`

Expense detail.

`/expenses/:id/edit`

Edit expense.

`/split-bill`

Net balance and split bill details.

`/settlements`

Settlement management.

`/reports`

Monthly financial reports.

`/settings`

Profile and workspace settings.

## 8.3 Workspace Routing

Setelah login:

- Jika belum memiliki workspace, tampilkan workspace onboarding.
- Jika sudah memiliki workspace tetapi belum ada anggota kedua, tampilkan invitation screen.
- Jika workspace sudah memiliki dua anggota, arahkan ke Dashboard.

---

# 9. UI/UX DESIGN REQUIREMENTS

## 9.1 Design Direction

Design style: Modern Minimalist Fintech Dashboard.

Visual characteristics:
- Dark mode.
- Clean interface.
- Premium SaaS appearance.
- Modern typography.
- Subtle borders.
- Rounded cards.
- Minimal gradients.
- Consistent spacing.
- Strong visual hierarchy.
- Responsive design.

Avoid:
- Excessive glassmorphism.
- Too many decorative gradients.
- Overly colorful interfaces.
- Excessive card nesting.
- Generic AI-generated dashboard appearance.
- Unnecessary animations.
- Dense tables without proper spacing.

## 9.2 Color Palette

| Element | Color |
|---|---|
| Main Background | #0B0F14 |
| Sidebar | #111821 |
| Card Background | #151D27 |
| Elevated Card | #1B2632 |
| Border | #263241 |
| Primary Green | #22C58B |
| Danger Red | #F16B75 |
| Warning | #F4B860 |
| Primary Text | #F3F6FA |
| Secondary Text | #929EAD |

## 9.3 Typography

Use Inter.

Hierarchy:
- Page heading: 24–30px.
- Section heading: 16–20px.
- Body: 14–16px.
- Supporting text: 12–13px.
- Financial amount: 28–36px.

Financial values should use tabular numerals.

Currency format:
`Rp100.000`

Do not display floating-point decimals for IDR.

## 9.4 Desktop Layout

Use a persistent left sidebar.

Sidebar:
- Logo.
- Dashboard.
- Expenses.
- Split Bill.
- Settlement.
- Reports.
- Settings.
- Workspace member information.

Main content:
- Topbar.
- Page title.
- Main content.
- Summary cards.
- Transaction lists.

## 9.5 Mobile Layout

The application must be fully responsive.

On mobile:
- Replace desktop sidebar with bottom navigation or a compact navigation drawer.
- Stack financial summary cards.
- Forms use full available width.
- Transaction cards remain readable.
- Buttons are touch-friendly.
- Tables should become mobile-friendly lists or horizontally scrollable sections.

Minimum supported viewport: 320px width.

## 9.6 Design States

Every page must support:

- Loading state.
- Empty state.
- Error state.
- Success feedback.
- Disabled button state.
- Form validation.
- Confirmation dialog.

Do not leave users with blank screens during data fetching.

---

# 10. DATABASE ARCHITECTURE

Use Supabase PostgreSQL.

All monetary amounts must use BIGINT in IDR.

Never use floating-point types for financial calculations.

## 10.1 profiles

Purpose: Store user profile information.

Fields:
- id: UUID, primary key, references auth.users.
- display_name: VARCHAR.
- created_at: TIMESTAMPTZ.
- updated_at: TIMESTAMPTZ.

## 10.2 shared_spaces

Purpose: Store shared financial workspaces.

Fields:
- id: UUID, primary key.
- name: VARCHAR.
- currency: VARCHAR(3), default IDR.
- created_by: UUID, references profiles.
- created_at: TIMESTAMPTZ.

## 10.3 space_members

Purpose: Link users to shared spaces.

Fields:
- id: UUID, primary key.
- space_id: UUID, references shared_spaces.
- user_id: UUID, references profiles.
- role: VARCHAR, owner/member.
- joined_at: TIMESTAMPTZ.

Constraints:
- Unique space_id + user_id.
- Maximum two active members.
- One active workspace membership per user for MVP.

Member capacity must be validated inside a database transaction, not only in the frontend.

## 10.4 space_invitations

Purpose: Manage invitation links.

Fields:
- id: UUID, primary key.
- space_id: UUID.
- invited_email: VARCHAR, nullable.
- token_hash: TEXT.
- expires_at: TIMESTAMPTZ.
- accepted_at: TIMESTAMPTZ, nullable.
- created_by: UUID.
- created_at: TIMESTAMPTZ.

Requirements:
- Use cryptographically secure random invitation tokens.
- Store token hashes rather than raw tokens.
- Tokens are single-use.
- Tokens expire.
- Joining must validate the authenticated user.
- Do not allow a third member.

## 10.5 categories

Purpose: Store expense categories.

Fields:
- id: UUID, primary key.
- space_id: UUID.
- name: VARCHAR.
- icon: VARCHAR.
- is_active: BOOLEAN.
- created_at: TIMESTAMPTZ.

## 10.6 expenses

Purpose: Store expense transactions.

Fields:
- id: UUID, primary key.
- space_id: UUID.
- title: VARCHAR.
- total_amount: BIGINT.
- expense_date: DATE.
- category_id: UUID.
- paid_by_user_id: UUID.
- split_mode: VARCHAR, equal/custom.
- note: TEXT, nullable.
- created_by: UUID.
- updated_by: UUID.
- created_at: TIMESTAMPTZ.
- updated_at: TIMESTAMPTZ.
- deleted_at: TIMESTAMPTZ, nullable.

## 10.7 expense_shares

Purpose: Store each participant's financial responsibility.

Fields:
- id: UUID, primary key.
- expense_id: UUID.
- user_id: UUID.
- share_amount: BIGINT.

Constraints:
- Unique expense_id + user_id.
- Exactly two active shares per expense.
- Sum of shares must equal expense total.
- Shares cannot be negative.

## 10.8 settlements

Purpose: Store actual debt payments.

Fields:
- id: UUID, primary key.
- space_id: UUID.
- from_user_id: UUID.
- to_user_id: UUID.
- amount: BIGINT.
- settled_at: TIMESTAMPTZ.
- note: TEXT, nullable.
- status: VARCHAR, active/reversed.
- created_by: UUID.
- created_at: TIMESTAMPTZ.
- reversed_at: TIMESTAMPTZ, nullable.
- reversed_by: UUID, nullable.
- reversal_reason: TEXT, nullable.

Only active settlement records affect the current net balance.

## 10.9 Monthly Report

Do not create a separate monthly report table for MVP.

Generate reports dynamically from:
- expenses.
- expense_shares.
- settlements.

Use database queries, views, or RPC functions.

---

# 11. DATABASE RELATIONSHIPS

Required relationships:

- auth.users → profiles: one-to-one.
- profiles → space_members: one-to-many.
- shared_spaces → space_members: one-to-many.
- shared_spaces → expenses: one-to-many.
- shared_spaces → settlements: one-to-many.
- shared_spaces → categories: one-to-many.
- shared_spaces → space_invitations: one-to-many.
- expenses → expense_shares: one-to-two.
- profiles → expenses: payer relationship.
- profiles → expense_shares: share ownership.
- profiles → settlements: sender and receiver relationships.

Ensure all foreign keys and delete behaviors preserve financial data integrity.

---

# 12. SECURITY REQUIREMENTS

Supabase Row Level Security (RLS) is mandatory.

Never rely exclusively on frontend route protection.

## 12.1 Authentication Security

- Use Supabase Auth.
- Protect authenticated routes.
- Never expose service role keys.
- Store only publishable credentials in frontend environment variables.
- Use environment variables for project configuration.

## 12.2 Database Security

Enable RLS for every table containing private data.

Rules:
1. A user can only access a workspace where they are an active member.
2. A user can only read expenses belonging to their workspace.
3. A user cannot read another workspace's financial data.
4. A user cannot join a full workspace.
5. A user cannot insert settlement records outside their workspace.
6. Only authorized members can edit shared transactions.
7. Invitation tokens must not be publicly readable in plaintext.
8. Sensitive membership changes must go through secure database functions.

Use secure PostgreSQL functions for:
- Workspace creation.
- Invitation acceptance.
- Expense creation and update.
- Settlement creation.
- Settlement reversal.
- Net balance calculation.

Use SECURITY DEFINER only where required, with a fixed search_path and explicit authorization checks.

---

# 13. TECHNICAL STACK

## Frontend

- React.
- TypeScript.
- Vite.
- Tailwind CSS v4.
- React Router.
- Lucide React.

## Backend

- Supabase.
- PostgreSQL.
- Supabase Auth.
- PostgreSQL Functions / RPC.
- Row Level Security.

## Recommended Supporting Libraries

- React Hook Form for form management.
- Zod for validation.
- TanStack Query for server state and caching.
- Recharts for monthly charts.
- date-fns for date formatting and date operations.

Use libraries only where they materially simplify implementation.

## Deployment

- Vercel for frontend hosting.
- Supabase for backend.
- Environment variables configured securely in deployment settings.

---

# 14. PROJECT STRUCTURE

Use a modular feature-based architecture.

shared-expense/

src/
- components/
  - layout/
  - ui/
- features/
  - auth/
  - workspace/
  - expenses/
  - split-bill/
  - settlements/
  - reports/
  - settings/
- hooks/
- lib/
  - supabase.ts
- services/
- types/
- utils/
- App.tsx
- main.tsx
- index.css

supabase/
- migrations/
- seed.sql (optional development data)

Root:
- .env.example
- .gitignore
- package.json
- vite.config.ts
- tsconfig.json
- README.md

Keep financial calculation logic separate from UI components.

Create reusable functions for:
- calculateNetBalance.
- calculateExpenseShares.
- calculateRemainingDebt.
- formatIDR.
- validateSettlement.

Financial calculations must have unit tests.

---

# 15. BUSINESS RULES & EDGE CASES

## 15.1 Odd Amounts

For equal split of odd Rupiah amounts, distribute the remainder Rp1 deterministically.

Default:
- First workspace member receives the floor amount.
- Second workspace member receives the remainder.

Always ensure the sum equals the original expense.

Show the actual allocation in the preview before saving.

## 15.2 Expense Editing

If an expense is edited:
- Update its expense details.
- Update both expense shares atomically.
- Recalculate net balance.
- Update the dashboard.

If historical settlements exist, display a warning that editing the expense may change the current debt direction or balance.

## 15.3 Expense Deletion

Use soft deletion.

When an expense is deleted:
- Exclude it from active expense calculations.
- Exclude its shares from net balance.
- Keep historical record information.
- Recalculate current balance.

## 15.4 Settlement Reversal

A settlement cannot be silently deleted.

Reversal must:
- Require confirmation.
- Require a reason.
- Record who reversed it.
- Preserve the original settlement.
- Remove its financial effect from active balance calculations.

## 15.5 Balance Consistency

For every valid workspace:

User A Net Balance + User B Net Balance = 0.

The database must preserve this invariant.

## 15.6 Race Conditions

Settlement creation must be atomic.

A settlement must not be accepted based on stale frontend balance data.

Perform balance validation and settlement insertion inside a secure database transaction or RPC function.

## 15.7 Timezone

- Store timestamps in UTC.
- Use Asia/Jakarta for display.
- Expense date must be treated as a local calendar date, not shifted unexpectedly by timezone conversion.
- Monthly reports must use the selected calendar month.

---

# 16. ACCEPTANCE TESTING

The following scenarios are mandatory.

## Test 1 — Workspace Creation

Expected:
- User A creates workspace.
- User B joins.
- Both see the same workspace.
- Third user cannot join.

## Test 2 — Equal Split

Input:
- Expense: Rp100.000.
- Payer: A.
- Split: 50:50.

Expected:
- A balance: +Rp50.000.
- B balance: -Rp50.000.

## Test 3 — Alternating Payments

Input:
1. A pays Rp100.000, split 50:50.
2. B pays Rp40.000, split 50:50.

Expected:
- A balance: +Rp30.000.
- B balance: -Rp30.000.

## Test 4 — Custom Split

Input:
- A pays Rp100.000.
- A share: Rp70.000.
- B share: Rp30.000.

Expected:
- A balance: +Rp30.000.
- B balance: -Rp30.000.

## Test 5 — Balance Reversal

Input:
1. A pays Rp100.000, split 50:50.
2. B pays Rp120.000, split 50:50.

Expected:
- A balance: -Rp10.000.
- B balance: +Rp10.000.

## Test 6 — Partial Settlement

Input:
- B owes A Rp100.000.
- B records payment Rp30.000.

Expected:
- Remaining debt: Rp70.000.
- Balance recalculated.

## Test 7 — Full Settlement

Input:
- Remaining debt: Rp70.000.
- B records payment Rp70.000.

Expected:
- Balance: Rp0.
- Status: All Set.

## Test 8 — Monthly Report

Input:
- January expenses: Rp300.000.
- February expenses: Rp200.000.

Expected:
- January report: Rp300.000.
- February report: Rp200.000.
- Settlement records are not included in expense totals.
- Current balance remains cumulative across both months.

## Test 9 — Security

Expected:
- User outside workspace cannot access its expenses.
- User outside workspace cannot read settlements.
- Invalid invitation token is rejected.
- Expired invitation token is rejected.

## Test 10 — Persistence

Expected:
- Refresh page.
- Logout.
- Login again.
- All existing transactions and balances remain correct.

---

# 17. OUT OF SCOPE — MVP

Do not implement the following features in the first version:

- More than two members.
- Multiple workspaces per user.
- Payment gateway.
- Direct bank integration.
- Automatic bank transaction detection.
- OCR receipt scanning.
- AI expense categorization.
- Per-item food splitting.
- Multiple payers per expense.
- Recurring expenses.
- Budget planning.
- WhatsApp notifications.
- Currency conversion.
- Multi-currency accounting.
- Native mobile applications.

Focus on completing the core expense and net balance workflow first.

---

# 18. DEVELOPMENT PHASES

## Phase 1 — Foundation & Authentication

Deliverables:
- React + TypeScript project.
- Tailwind configuration.
- Dark design system.
- Supabase connection.
- Authentication.
- Profiles.
- Workspace creation.
- Invitation system.
- RLS policies.

Completion criteria:
Two users can log in and join the same workspace securely.

## Phase 2 — Expense Management

Deliverables:
- Dashboard.
- Expense form.
- Equal split.
- Custom split.
- Expense history.
- Edit and delete.

Completion criteria:
Users can create and manage expense records.

## Phase 3 — Net Balance Engine

Deliverables:
- Balance calculation.
- Balance reversal.
- Real-time or query-based balance refresh.
- Split bill overview.

Completion criteria:
All required financial scenarios pass automated tests.

## Phase 4 — Settlement

Deliverables:
- Partial settlement.
- Full settlement.
- Settlement history.
- Settlement reversal.
- Atomic database validation.

Completion criteria:
Actual money transfers are correctly reflected in outstanding debt.

## Phase 5 — Monthly Reports

Deliverables:
- Monthly filter.
- Category breakdown.
- User comparison.
- Monthly charts.
- Current balance summary.

Completion criteria:
Monthly calculations match the underlying database transactions.

## Phase 6 — QA & Deployment

Deliverables:
- Full testing.
- Security audit.
- Responsive testing.
- Error handling.
- Production configuration.
- Vercel deployment.
- README documentation.

Completion criteria:
The application can be used by two real accounts without mock data.

---

# 19. FINAL INSTRUCTIONS FOR ANTIGRAVITY

Act as a senior full-stack engineer, product designer, database architect, and QA engineer.

Build Shared Expense according to this PRD.

Implementation requirements:

1. Read the complete PRD before starting development.
2. Build a working application, not merely a visual mockup.
3. Follow the defined financial logic exactly.
4. Prioritize Net Balance accuracy.
5. Use modular React + TypeScript architecture.
6. Use Supabase PostgreSQL as the persistent data source.
7. Implement database migrations and RLS policies.
8. Never expose Supabase secret or service role credentials.
9. Do not use hardcoded mock financial data in production.
10. Do not fake successful authentication or database operations.
11. Provide meaningful loading, empty, success, and error states.
12. Maintain responsive desktop and mobile layouts.
13. Write unit tests for the financial calculation engine.
14. Write integration tests for authentication, workspace, expense, and settlement workflows where practical.
15. Verify every acceptance test in this PRD.
16. Keep documentation updated.
17. Do not silently omit requirements.
18. If a required Supabase credential is unavailable, create the appropriate environment template and clearly document the setup requirement. Never invent credentials.
19. Do not deploy publicly or expose user financial data without authorization.

## Implementation Workflow

Work in the following order:

- First, inspect the project directory.
- Second, initialize the React project if it does not exist.
- Third, build the design system and application shell.
- Fourth, configure Supabase.
- Fifth, implement database migrations and security.
- Sixth, implement authentication and workspace onboarding.
- Seventh, implement expense management.
- Eighth, implement the Net Balance engine.
- Ninth, implement settlement.
- Tenth, implement monthly reporting.
- Finally, run tests and document the results.

Do not build every feature in one giant component.

Use reusable components, clear types, service layers, and maintainable code.

At the end of every development phase:
- Summarize implemented features.
- List changed files.
- Report tests executed and their results.
- Identify unresolved issues.
- Confirm whether the phase acceptance criteria passed.

**FINAL PRODUCT OBJECTIVE**

Deliver a fully functional, secure, responsive, dark-mode web application that allows exactly two people to manage shared expenses, automatically calculate net debt through alternating payments, record partial or full settlements, and review monthly financial activity.

The most important requirement is financial correctness. A beautiful dashboard is not sufficient if the Net Balance calculation is incorrect.