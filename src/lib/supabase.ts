import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabasePublishableKey = import.meta.env
  .VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export function isValidSupabaseConfig(
  url: string | undefined,
  publishableKey: string | undefined,
): boolean {
  if (!url || !publishableKey) {
    return false;
  }

  const trimmedUrl = url.trim();
  const trimmedKey = publishableKey.trim();

  if (
    !trimmedUrl ||
    !trimmedKey ||
    trimmedUrl.includes('your-project-id') ||
    trimmedUrl.includes('your-project-ref') ||
    trimmedKey.includes('your-supabase-publishable-key') ||
    trimmedKey.startsWith('sb_secret_')
  ) {
    return false;
  }

  try {
    const parsed = new URL(trimmedUrl);
    const isAllowedProtocol =
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'));
    const isRootPath = parsed.pathname === '/' || parsed.pathname === '';
    return isAllowedProtocol && isRootPath;
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = isValidSupabaseConfig(
  supabaseUrl,
  supabasePublishableKey,
);

if (!supabaseUrl || !supabasePublishableKey) {
  console.warn(
    'Supabase environment variables missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.',
  );
}

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabasePublishableKey || 'placeholder-publishable-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  },
);
