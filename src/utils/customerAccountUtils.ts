import { Customer } from '../types';

export const DUPLICATE_ACCOUNT_NO_1_ERROR =
  'This Account Number is already assigned to another customer. Please enter a unique number.';

/**
 * Normalizes an optional customer Account No. 1 value:
 * - Trims leading/trailing whitespace.
 * - Returns undefined for null, undefined, or blank/whitespace-only inputs.
 */
export function normalizeAccountNo1(val?: string | number | null): string | undefined {
  if (val === undefined || val === null) return undefined;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Case-insensitive canonical key for Account No. 1 uniqueness comparison.
 * Returns null for blank/empty values so multiple customers may have blank Account No. 1.
 */
export function getAccountNo1CanonicalKey(val?: string | number | null): string | null {
  const normalized = normalizeAccountNo1(val);
  return normalized ? normalized.toLowerCase() : null;
}

/**
 * Finds another customer record already using the same Account No. 1
 * (trimming spaces and comparing case-insensitively).
 * Excludes `excludeCustomerId` when editing an existing customer.
 */
export function findDuplicateAccountNo1Customer(
  customers: Customer[],
  accountNo1?: string | number | null,
  excludeCustomerId?: string
): Customer | undefined {
  const targetKey = getAccountNo1CanonicalKey(accountNo1);
  if (!targetKey) return undefined;

  return customers.find(
    (c) =>
      c.id !== excludeCustomerId &&
      getAccountNo1CanonicalKey(c.accountNo1) === targetKey
  );
}
