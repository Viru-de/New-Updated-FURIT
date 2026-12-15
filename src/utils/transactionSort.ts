import { compareDates } from './formatters';

export interface SortableTransaction {
  id?: string;
  date?: string;
  createdAt?: string;
  sequenceNumber?: number;
}

function getCreatedAtMs(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns a new array sorted newest-first using transaction date, creation timestamp,
 * sequence number, and original array order (higher index = newer) as final tie-breaker.
 */
export function sortTransactionsNewestFirst<T extends SortableTransaction>(
  items: readonly T[]
): T[] {
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const dateA = a.item.date || '';
      const dateB = b.item.date || '';
      if (dateA || dateB) {
        if (!dateA) return 1;
        if (!dateB) return -1;
        const dateCmp = compareDates(dateB, dateA);
        if (dateCmp !== 0) return dateCmp;
      }

      const timeA = getCreatedAtMs(a.item.createdAt);
      const timeB = getCreatedAtMs(b.item.createdAt);
      if (timeA !== timeB) return timeB - timeA;

      if (a.item.createdAt && b.item.createdAt) {
        const strCmp = b.item.createdAt.localeCompare(a.item.createdAt);
        if (strCmp !== 0) return strCmp;
      }

      const seqA = a.item.sequenceNumber ?? 0;
      const seqB = b.item.sequenceNumber ?? 0;
      if (seqA !== seqB) return seqB - seqA;

      // Items appended later to storage have a higher original index
      return b.idx - a.idx;
    })
    .map((entry) => entry.item);
}

/**
 * Sorts chronologically computed ledger/crate entries for newest-first screen display
 * without modifying running balances, totals, or closing balance.
 * Opening Balance rows are placed after older transaction rows at the bottom.
 */
export function sortLedgerEntriesNewestFirst<
  T extends { referenceType?: string; id?: string; particulars?: string }
>(entries: readonly T[]): T[] {
  const openingRows: T[] = [];
  const txRows: T[] = [];

  for (const entry of entries) {
    const isOpening =
      entry.referenceType === 'Opening Balance' ||
      Boolean(entry.id && entry.id.startsWith('ob-')) ||
      Boolean(entry.particulars && entry.particulars.startsWith('Opening Crate Balance'));
    if (isOpening) {
      openingRows.push(entry);
    } else {
      txRows.push(entry);
    }
  }

  return [...txRows.reverse(), ...openingRows];
}
