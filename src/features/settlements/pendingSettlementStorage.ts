export const PENDING_SETTLEMENT_STORAGE_PREFIX =
  'shared-expense:pending-settlement:';

export interface PendingSettlementRecord {
  userId: string;
  spaceId: string;
  actionSignature: string;
  clientRequestId: string;
  hadUncertainFailure: boolean;
}

export function normalizeAuthOrSpaceId(
  value: string | undefined | null,
): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

export function getPendingSettlementStorageKey(
  userId: string,
  spaceId: string,
): string {
  return `${PENDING_SETTLEMENT_STORAGE_PREFIX}${userId}:${spaceId}`;
}

export function parsePendingSettlementRecord(
  raw: string,
): PendingSettlementRecord | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }

    const candidate = parsed as Partial<PendingSettlementRecord>;
    const userId = normalizeAuthOrSpaceId(candidate.userId);
    const spaceId = normalizeAuthOrSpaceId(candidate.spaceId);
    const clientRequestId = normalizeAuthOrSpaceId(candidate.clientRequestId);

    if (
      !userId ||
      !spaceId ||
      !clientRequestId ||
      typeof candidate.actionSignature !== 'string' ||
      candidate.actionSignature.length === 0
    ) {
      return null;
    }

    return {
      userId,
      spaceId,
      actionSignature: candidate.actionSignature,
      clientRequestId,
      hadUncertainFailure: Boolean(candidate.hadUncertainFailure),
    };
  } catch {
    return null;
  }
}

export function readPendingSettlementRecord(
  userId: string | null | undefined,
  spaceId: string | null | undefined,
): PendingSettlementRecord | null {
  const normalizedUserId = normalizeAuthOrSpaceId(userId);
  const normalizedSpaceId = normalizeAuthOrSpaceId(spaceId);
  if (!normalizedUserId || !normalizedSpaceId || typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(
      getPendingSettlementStorageKey(normalizedUserId, normalizedSpaceId),
    );
    if (!raw) {
      return null;
    }

    const parsed = parsePendingSettlementRecord(raw);
    if (
      !parsed ||
      parsed.userId !== normalizedUserId ||
      parsed.spaceId !== normalizedSpaceId
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function writePendingSettlementRecord(
  record: PendingSettlementRecord,
): void {
  const normalizedUserId = normalizeAuthOrSpaceId(record.userId);
  const normalizedSpaceId = normalizeAuthOrSpaceId(record.spaceId);
  const normalizedClientReqId = normalizeAuthOrSpaceId(record.clientRequestId);
  if (
    !normalizedUserId ||
    !normalizedSpaceId ||
    !normalizedClientReqId ||
    typeof window === 'undefined'
  ) {
    return;
  }

  try {
    window.sessionStorage.setItem(
      getPendingSettlementStorageKey(normalizedUserId, normalizedSpaceId),
      JSON.stringify({
        userId: normalizedUserId,
        spaceId: normalizedSpaceId,
        actionSignature: record.actionSignature,
        clientRequestId: normalizedClientReqId,
        hadUncertainFailure: Boolean(record.hadUncertainFailure),
      } satisfies PendingSettlementRecord),
    );
  } catch {
    // Ignore storage quota / private mode restrictions safely.
  }
}

export function clearPendingSettlementRecord(
  userId: string | null | undefined,
  spaceId: string | null | undefined,
): void {
  const normalizedUserId = normalizeAuthOrSpaceId(userId);
  const normalizedSpaceId = normalizeAuthOrSpaceId(spaceId);
  if (!normalizedUserId || !normalizedSpaceId || typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.removeItem(
      getPendingSettlementStorageKey(normalizedUserId, normalizedSpaceId),
    );
  } catch {
    // Ignore storage restrictions safely.
  }
}

/**
 * Clears resolved or legacy/malformed pending settlement entries on logout or
 * account switch, while retaining entries marked `hadUncertainFailure: true`
 * scoped to `(userId, spaceId)` so retry reconciliation can recover safely
 * if that user logs back in.
 */
export function clearResolvedPendingSettlements(
  targetUserId?: string | null,
): void {
  if (typeof window === 'undefined') return;
  const normalizedTargetUserId = normalizeAuthOrSpaceId(targetUserId);

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (!key || !key.startsWith(PENDING_SETTLEMENT_STORAGE_PREFIX)) {
        continue;
      }

      const raw = window.sessionStorage.getItem(key);
      const parsed = raw ? parsePendingSettlementRecord(raw) : null;

      if (
        !parsed ||
        key !== getPendingSettlementStorageKey(parsed.userId, parsed.spaceId)
      ) {
        keysToRemove.push(key);
        continue;
      }

      const appliesToUser =
        !normalizedTargetUserId || parsed.userId === normalizedTargetUserId;

      if (appliesToUser && !parsed.hadUncertainFailure) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restrictions safely.
  }
}
