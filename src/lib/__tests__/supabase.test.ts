import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidSupabaseConfig } from '../supabase';

describe('Supabase environment configuration hygiene', () => {
  it('rejects placeholder template values, /rest/v1/ suffixes, and secret keys', () => {
    expect(
      isValidSupabaseConfig(
        'https://your-project-id.supabase.co',
        'your-supabase-publishable-key',
      ),
    ).toBe(false);

    expect(
      isValidSupabaseConfig(
        'https://your-project-ref.supabase.co',
        'sb_publishable_example123',
      ),
    ).toBe(false);

    expect(
      isValidSupabaseConfig(
        'https://example-proj.supabase.co/rest/v1/',
        'sb_publishable_example123',
      ),
    ).toBe(false);

    expect(
      isValidSupabaseConfig(
        'https://example-proj.supabase.co',
        'sb_secret_never_use_in_browser',
      ),
    ).toBe(false);

    expect(isValidSupabaseConfig('', 'sb_publishable_example123')).toBe(false);
    expect(
      isValidSupabaseConfig('https://example-proj.supabase.co', ''),
    ).toBe(false);
  });

  it('accepts valid Supabase root URLs and local Supabase dev URLs with publishable key', () => {
    expect(
      isValidSupabaseConfig(
        'https://example-proj.supabase.co',
        'sb_publishable_example123',
      ),
    ).toBe(true);

    expect(
      isValidSupabaseConfig(
        'http://localhost:54321',
        'sb_publishable_example123',
      ),
    ).toBe(true);
  });

  it('keeps .env.example strictly as clean non-secret root URL placeholders', () => {
    const envExamplePath = path.resolve(process.cwd(), '.env.example');
    const content = fs.readFileSync(envExamplePath, 'utf8');

    expect(content).toContain(
      'VITE_SUPABASE_URL=https://your-project-id.supabase.co',
    );
    expect(content).toContain(
      'VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key',
    );
    expect(content).not.toContain('/rest/v1');
    expect(content).not.toContain('sb_publishable_');
    expect(content).not.toContain('sb_secret_');
  });
});
