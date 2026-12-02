export function getSafeRedirectPath(
  target: string | null | undefined,
  fallback = '/dashboard',
): string {
  if (!target) return fallback;
  if (target.startsWith('/') && !target.startsWith('//')) {
    return target;
  }
  return fallback;
}
