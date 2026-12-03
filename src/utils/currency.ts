const idrIntegerFormatter = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
});

/**
 * Formats a whole IDR integer (number or bigint) into `Rp100.000` (or `-Rp100.000`
 * if negative) without decimal digits, matching PRD Section 9.3.
 */
export function formatIDR(amount: number | bigint): string {
  if (typeof amount === 'bigint') {
    const abs = amount < 0n ? -amount : amount;
    const absFormatted = idrIntegerFormatter.format(abs);
    return amount < 0n ? `-Rp${absFormatted}` : `Rp${absFormatted}`;
  }
  if (!Number.isFinite(amount)) {
    return 'Rp0';
  }
  const rounded = Math.trunc(amount);
  const absFormatted = idrIntegerFormatter.format(Math.abs(rounded));
  return rounded < 0 ? `-Rp${absFormatted}` : `Rp${absFormatted}`;
}

/**
 * Parses a user-entered Rupiah string (e.g. "100.000", "Rp100.000", "0")
 * into a safe non-negative integer. Returns null if invalid.
 */
export function parseIDRInput(raw: string): number | null {
  const digitsOnly = raw.replace(/[^0-9]/g, '');
  if (!digitsOnly) return null;
  const parsed = Number(digitsOnly);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

/**
 * Formats digit input with thousand dot separators for live IDR input UX.
 */
export function formatIDRInputDigits(raw: string): string {
  const parsed = parseIDRInput(raw);
  if (parsed === null) return '';
  return idrIntegerFormatter.format(parsed);
}
