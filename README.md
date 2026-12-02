# Shared Expense

Personal Shared Expense & Split Bill Tracker untuk dua orang dengan perhitungan **Net Balance** otomatis, pencatatan settlement parsial/penuh, dan laporan bulanan (IDR).

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS v4, React Router, TanStack Query, React Hook Form, Zod, Lucide React
- **Backend:** Supabase (PostgreSQL, Supabase Auth, Row Level Security, RPC Functions)

## Environment Variables

Salin `.env.example` menjadi `.env.local` lalu isi dengan kredensial Supabase project Anda:

```bash
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

> Jangan pernah menaruh `service_role` key pada frontend atau file `.env` client.

## Setup Lokal

1. Install dependencies:
   ```bash
   npm install
   ```
2. Jalankan migrasi SQL di folder `supabase/migrations/` ke project Supabase Anda (via Supabase CLI atau SQL Editor berurutan `0001` → `0002` → `0003` ...).
3. Jalankan development server:
   ```bash
   npm run dev
   ```
4. Verifikasi typecheck, lint, test, dan production build:
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```
